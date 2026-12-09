"""Fetches CMDB/Zabbix data and stores it in the local cache (db.py).

This is the only place that performs live Jira/Zabbix calls; API routers
read the results back from db.get(...).

Sync strategy:
- CMDB/Zabbix/vCenter *inventory* (VMs, hosts, clusters) is re-fetched only
  when the cached copy is older than _METADATA_TTL_SECONDS (12 h by default),
  or when force_metadata=True (manual "Оновити дані" button).
- Zabbix *metrics* (metric_hourly) are always synced incrementally: new hosts
  get a 7-day backfill once, then every sync adds only the last 5 hours of
  raw history — one small Zabbix.history.get call per value type.
- vCenter *perf* is also incremental: new VMs get a 90-day backfill, then
  every metadata-refresh sync queries the last 2 days of daily rollups.
"""
from __future__ import annotations

import asyncio
import logging
import time
from datetime import datetime, timezone

from app.config import settings
from app.services import analyzer, cmdb_tracker, db, jira_client, metrics_store, response_cache, vcenter_client, zabbix_client

log = logging.getLogger(__name__)

# Resource periods offered in the UI — period stats are computed on-the-fly
# from metric_hourly for any of these.
PERIODS = (1, 3, 7, 14, 30, 90)

_BACKFILL_DAYS = 7  # raw history retention on this Zabbix instance is ~7 days
_HISTORY_LOOKBACK_SECONDS = 5 * 3600  # covers the 4h sync interval + margin

_VC_BACKFILL_DAYS = 90  # Level-1 daily archive retention (default 1 year)
_VC_INCREMENTAL_DAYS = 2

# CMDB/Zabbix/vCenter inventory is re-fetched at most this often.
# Between metadata refreshes, only Zabbix metric_hourly is updated (fast).
_METADATA_TTL_SECONDS = 12 * 3600

_DECOMMISSIONED_STATUSES = {
    "Decommissioned", "decommissioned", "Decommisioned",  # common spellings
    "Виведено з експлуатації", "Retired", "retired",
    "Disposed", "disposed",
}

_in_progress = False

_TRACKED_VM_FIELDS = ("vcpu", "vram_gb", "cluster", "status", "os_family")


def _track_vm_config_changes(vms: list[dict]) -> None:
    """Compare active VMs with the stored snapshot; write any field-level diffs."""
    now_ts = int(time.time())
    with db._connect() as conn:
        snapshot: dict[str, dict] = {
            row[0]: dict(zip(_TRACKED_VM_FIELDS, row[1:]))
            for row in conn.execute(
                "SELECT name, vcpu, vram_gb, cluster, status, os_family FROM vm_config_snapshot"
            ).fetchall()
        }
        current_names = {vm["name"] for vm in vms if vm.get("name")}
        changes: list[tuple] = []
        for vm in vms:
            name = vm.get("name")
            if not name:
                continue
            if name not in snapshot:
                if snapshot:  # skip "added" flood on very first sync
                    changes.append((name, "added", None, None, now_ts))
            else:
                prev = snapshot[name]
                for field in _TRACKED_VM_FIELDS:
                    old_s = str(prev[field]) if prev.get(field) is not None else None
                    new_s = str(vm[field]) if vm.get(field) is not None else None
                    if old_s != new_s:
                        changes.append((name, field, old_s, new_s, now_ts))
        for name in snapshot:
            if name not in current_names:
                changes.append((name, "removed", None, None, now_ts))
        if changes:
            conn.executemany(
                "INSERT INTO vm_config_changes (name, change_type, old_value, new_value, detected_at) "
                "VALUES (?, ?, ?, ?, ?)",
                changes,
            )
        conn.execute("DELETE FROM vm_config_snapshot")
        seen_names: set[str] = set()
        snapshot_rows = []
        for vm in vms:
            name = vm.get("name")
            if name and name not in seen_names:
                seen_names.add(name)
                snapshot_rows.append((
                    name, vm.get("vcpu"), vm.get("vram_gb"),
                    vm.get("cluster"), vm.get("status"), vm.get("os_family"), now_ts,
                ))
        conn.executemany(
            "INSERT INTO vm_config_snapshot (name, vcpu, vram_gb, cluster, status, os_family, seen_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?)",
            snapshot_rows,
        )
        conn.commit()
    if changes:
        log.info("VM config changes recorded: %d events", len(changes))


def _metadata_age_seconds() -> float:
    """Seconds since CMDB/Zabbix inventory was last fetched, or +inf if never."""
    cached = db.get("vms")
    if cached is None:
        return float("inf")
    _, updated_at_str = cached
    updated_at = datetime.fromisoformat(updated_at_str)
    return (datetime.now(timezone.utc) - updated_at).total_seconds()


def is_in_progress() -> bool:
    return _in_progress


def get_synced_at() -> str | None:
    cached = db.get("vms")
    return cached[1] if cached else None


def _bucket_history(
    history: dict[str, list[tuple[int, float]]],
    item_meta: dict[str, tuple[str, str, str]],
) -> list[tuple[str, str, str, int, float, float, float, float]]:
    """Group raw (itemid -> [(clock, value), ...]) points into hourly buckets."""
    buckets: dict[tuple[str, str, int], list[float]] = {}
    for itemid, points in history.items():
        hid, key, _ = item_meta[itemid]
        for clock, value in points:
            hour_clock = clock - (clock % 3600)
            buckets.setdefault((hid, key, hour_clock), []).append(value)

    result = []
    for (hid, key, hour_clock), vals in buckets.items():
        if key == zabbix_client.ITEM_DISK_FREE_PCT and len(vals) > 1:
            # Multiple partitions normalized to one key: use min (worst partition).
            # avg/min/max fields still reflect the per-partition spread for the record.
            agg = min(vals)
        else:
            agg = sum(vals) / len(vals)
        result.append(("zabbix", hid, key, hour_clock, agg, min(vals), max(vals), float(len(vals))))
    return result


async def _sync_metrics(hostids: list[str]) -> None:
    """Bring `metric_hourly` up to date for the given Zabbix hostids.

    New hosts (no stored history yet) are backfilled with ~7 days of raw
    history (the retention limit on this Zabbix instance). All hosts then
    get an incremental update from the last few hours of raw history.
    """
    if not hostids:
        return

    items = await zabbix_client.get_metric_items(hostids)
    if not items:
        return
    # Normalize all vfs.fs.size[*,pfree] variants (C:, /var, /home, …) to a
    # single canonical key so _bucket_history aggregates them per host/hour.
    def _normalize_key(key: str) -> str:
        if zabbix_client._DISK_FREE_SEARCH in key:
            return zabbix_client.ITEM_DISK_FREE_PCT
        for prefix in zabbix_client._VMWARE_HV_PREFIXES:
            if key.startswith(prefix):
                return prefix
        return key

    item_meta = {
        i["itemid"]: (i["hostid"], _normalize_key(i["key_"]), i["value_type"])
        for i in items
    }

    itemids_by_type: dict[str, list[str]] = {}
    for iid, (_, _, vt) in item_meta.items():
        itemids_by_type.setdefault(vt, []).append(iid)

    time_till = int(time.time())

    # Hosts with VMware HV items in Zabbix but no VMware CPU data in DB yet
    # (e.g. VMware item support was added after initial sync populated only disk data)
    host_has_vmware = {
        hid for _, (hid, key, _) in item_meta.items()
        if key == zabbix_client.ITEM_VMWARE_CPU_PCT
    }
    # Hosts that use vm.memory.utilization (direct %) instead of used/total pair
    # and haven't had it collected yet
    host_has_mem_util = {
        hid for _, (hid, key, _) in item_meta.items()
        if key == zabbix_client.ITEM_MEM_UTILIZATION
    }
    # Batch queries instead of N individual SQLite lookups (each opens a new connection)
    existing_zabbix = await asyncio.to_thread(metrics_store.get_hostids_with_data, "zabbix")
    existing_vmware_cpu = await asyncio.to_thread(metrics_store.get_hostids_with_metric, zabbix_client.ITEM_VMWARE_CPU_PCT, "zabbix")
    existing_mem_util = await asyncio.to_thread(metrics_store.get_hostids_with_metric, zabbix_client.ITEM_MEM_UTILIZATION, "zabbix")
    new_hostids = {
        h for h in set(hostids)
        if h not in existing_zabbix
        or (h in host_has_vmware and h not in existing_vmware_cpu)
        or (h in host_has_mem_util and h not in existing_mem_util)
    }
    if new_hostids:
        backfill_by_type: dict[str, list[str]] = {}
        for iid, (hid, _, vt) in item_meta.items():
            if hid in new_hostids:
                backfill_by_type.setdefault(vt, []).append(iid)
        history = await zabbix_client.get_recent_history(
            backfill_by_type, time_till - _BACKFILL_DAYS * 86400, time_till
        )
        await asyncio.to_thread(metrics_store.record_hours, _bucket_history(history, item_meta))
        log.info(
            "Backfilled %d days for %d hosts (%d vmware-triggered, %d mem-util-triggered)",
            _BACKFILL_DAYS, len(new_hostids),
            len(new_hostids & host_has_vmware),
            len(new_hostids & host_has_mem_util),
        )

    # Incremental update for everyone: bucket the last few hours of raw
    # history into metric_hourly (small window, fast).
    history = await zabbix_client.get_recent_history(
        itemids_by_type, time_till - _HISTORY_LOOKBACK_SECONDS, time_till
    )
    await asyncio.to_thread(metrics_store.record_hours, _bucket_history(history, item_meta))

    metrics_store.prune()


def _enrich_vm_clusters(
    vms: list[dict],
    vm_host_map: dict[str, str],
    vcenter_hosts: list[dict],
) -> list[dict]:
    """Fill missing cluster from vCenter host data.

    Priority: CMDB cluster → vCenter cluster → vCenter datacenter.
    """
    host_cluster: dict[str, str] = {}
    host_dc: dict[str, str] = {}
    for h in vcenter_hosts:
        moid = h["moid"]
        if h.get("cluster"):
            host_cluster[moid] = h["cluster"]
        if h.get("datacenter"):
            host_dc[moid] = h["datacenter"]

    result = []
    enriched_cluster = 0
    enriched_dc = 0
    for vm in vms:
        if vm.get("cluster"):
            result.append(vm)
            continue
        host_moid = vm_host_map.get(vm.get("name", ""))
        vc_cluster = host_cluster.get(host_moid) if host_moid else None
        if vc_cluster:
            vm = {**vm, "cluster": vc_cluster}
            enriched_cluster += 1
        else:
            dc = host_dc.get(host_moid) if host_moid else None
            if dc:
                vm = {**vm, "cluster": dc}
                enriched_dc += 1
        result.append(vm)
    if enriched_cluster or enriched_dc:
        log.info(
            "Enriched cluster for %d VMs from vCenter cluster, %d from Datacenter",
            enriched_cluster, enriched_dc,
        )
    return result


def _vcenter_perf_rows(perf: dict[str, list[dict]]) -> list[tuple[str, str, str, int, float, float, float, float]]:
    """Flatten vCenter daily perf points into metric_hourly rows."""
    rows: list[tuple[str, str, str, int, float, float, float, float]] = []
    for moid, points in perf.items():
        for p in points:
            for metric, a, lo, hi in (
                (vcenter_client.ITEM_VC_CPU, "cpu_avg", "cpu_min", "cpu_max"),
                (vcenter_client.ITEM_VC_MEM, "mem_avg", "mem_min", "mem_max"),
                (vcenter_client.ITEM_VC_DISK_IO, "disk_io_avg", "disk_io_min", "disk_io_max"),
                # Health metrics — single value (no meaningful min/max distinction)
                (vcenter_client.ITEM_VC_CPU_READY, "cpu_ready_ms", "cpu_ready_ms", "cpu_ready_ms"),
                (vcenter_client.ITEM_VC_CPU_COSTOP, "cpu_costop_ms", "cpu_costop_ms", "cpu_costop_ms"),
                (vcenter_client.ITEM_VC_MEM_BALLOON, "mem_balloon_kb", "mem_balloon_kb", "mem_balloon_kb"),
                (vcenter_client.ITEM_VC_MEM_SWAPPED, "mem_swapped_kb", "mem_swapped_kb", "mem_swapped_kb"),
            ):
                avg = p.get(a)
                if avg is None:
                    continue
                lo_val = p.get(lo)
                hi_val = p.get(hi)
                rows.append((
                    "vcenter", moid, metric, p["timestamp"], avg,
                    lo_val if lo_val is not None else avg,
                    hi_val if hi_val is not None else avg,
                    1.0,
                ))
    return rows


async def _sync_vcenter_metrics(vm_moids: dict[str, str], vcenter_vms: list[dict]) -> None:
    """Bring `metric_hourly` (source='vcenter') up to date for matched VMs.

    New VMs (no stored history yet) are backfilled with the full Level-1
    daily archive (~90 days). All VMs then get a short incremental refresh,
    plus a point-in-time disk-space-used % sample for this sync cycle.
    """
    if not vm_moids:
        return

    moids = list(set(vm_moids.values()))

    # Backfill if: no vcenter data at all, OR a specific counter is missing
    # (counters added after the initial backfill need a one-time historical fetch)
    # Batch queries instead of N×3 individual SQLite lookups
    existing_vc       = await asyncio.to_thread(metrics_store.get_hostids_with_data, "vcenter")
    existing_vc_ready = await asyncio.to_thread(metrics_store.get_hostids_with_metric, vcenter_client.ITEM_VC_CPU_READY, "vcenter")
    existing_vc_costop = await asyncio.to_thread(metrics_store.get_hostids_with_metric, vcenter_client.ITEM_VC_CPU_COSTOP, "vcenter")
    new_moids = [
        m for m in moids
        if m not in existing_vc
        or m not in existing_vc_ready
        or m not in existing_vc_costop
    ]
    if new_moids:
        perf = await vcenter_client.query_perf(new_moids, _VC_BACKFILL_DAYS)
        await asyncio.to_thread(metrics_store.record_hours, _vcenter_perf_rows(perf))
        log.info("Backfilled %d days of vCenter perf for %d VMs", _VC_BACKFILL_DAYS, len(new_moids))

    perf = await vcenter_client.query_perf(moids, _VC_INCREMENTAL_DAYS)
    await asyncio.to_thread(metrics_store.record_hours, _vcenter_perf_rows(perf))

    # Point-in-time disk-space-used % sample for this sync cycle.
    now_bucket = int(time.time()) // 3600 * 3600
    vc_by_moid = {v["moid"]: v for v in vcenter_vms}
    rows = []
    for moid in moids:
        pct = vc_by_moid.get(moid, {}).get("disk_used_pct")
        if pct is not None:
            rows.append(("vcenter", moid, vcenter_client.ITEM_VC_DISK_SPACE, now_bucket, pct, pct, pct, 1.0))
    await asyncio.to_thread(metrics_store.record_hours, rows)


async def _prewarm_response_cache() -> None:
    """Pre-compute heavy endpoint results right after sync so the first request is instant.

    Called immediately after response_cache.clear(). Runs in the background —
    any failure is logged and swallowed so it never breaks the sync cycle.
    """
    t0 = asyncio.get_event_loop().time()
    warmed = 0

    try:
        vms_cached = db.get("vms")
        if not vms_cached:
            return
        vms, updated_at = vms_cached

        # ── Comparison (CMDB vs Zabbix) ───────────────────────────────────────
        try:
            hosts_cached = db.get("zabbix_hosts")
            phys_cached  = db.get("physical_servers")
            if hosts_cached:
                zabbix_hosts, _ = hosts_cached
                physical_servers = phys_cached[0] if phys_cached else []
                resp = analyzer.build_comparison(vms, zabbix_hosts, physical_servers)
                resp.synced_at = updated_at
                response_cache.put("comparison", resp)
                warmed += 1
        except Exception:
            log.warning("Pre-warm comparison failed", exc_info=True)

        # ── Clusters (licensing) ──────────────────────────────────────────────
        try:
            clusters_cached = db.get("clusters")
            if clusters_cached:
                clusters, _ = clusters_cached
                resp = analyzer.build_clusters(clusters, vms)
                resp.synced_at = updated_at
                response_cache.put("clusters", resp)
                warmed += 1
        except Exception:
            log.warning("Pre-warm clusters failed", exc_info=True)

        # ── Physical servers ──────────────────────────────────────────────────
        try:
            servers_cached = db.get("physical_servers")
            hostid_map_cached = db.get("phys_hostid_map")
            if servers_cached and hostid_map_cached:
                servers, _ = servers_cached
                phys_hostid_map = hostid_map_cached[0]
                matched_phys_map = {
                    s["name"]: phys_hostid_map[s["name"]]
                    for s in servers if s.get("name") in phys_hostid_map
                }
                phys_metrics = await asyncio.to_thread(
                    metrics_store.get_period_metrics_batch, matched_phys_map, 30
                )
                resp = analyzer.build_physical_servers(servers, phys_metrics)
                resp.synced_at = updated_at
                response_cache.put("physical-servers:30", resp)
                warmed += 1
        except Exception:
            log.warning("Pre-warm physical-servers failed", exc_info=True)

        # ── Resources for most-used periods ──────────────────────────────────
        hostid_map_cached = db.get("vm_hostid_map")
        moid_map_cached   = db.get("vm_moid_map")
        if hostid_map_cached:
            vm_hostid_map = hostid_map_cached[0]
            vm_moid_map   = moid_map_cached[0] if moid_map_cached else {}
            matched_hostid_map = {
                vm["name"]: vm_hostid_map[vm["name"]]
                for vm in vms if vm.get("name") in vm_hostid_map
            }
            matched_moid_map = {
                vm["name"]: vm_moid_map[vm["name"]]
                for vm in vms if vm.get("name") in vm_moid_map
            }
            for period_days in (7, 30):
                try:
                    metrics_data = await asyncio.to_thread(
                        metrics_store.get_period_metrics_batch, matched_hostid_map, period_days
                    )
                    vc_metrics = await asyncio.to_thread(
                        metrics_store.get_vcenter_period_metrics_batch, matched_moid_map, period_days
                    )
                    trend_by_hostid = await asyncio.to_thread(
                        metrics_store.get_trends_and_availability_batch,
                        list(matched_hostid_map.values()), period_days,
                    )
                    trend_data = {
                        name: trend_by_hostid[hid]
                        for name, hid in matched_hostid_map.items()
                        if hid in trend_by_hostid
                    }
                    resp = analyzer.build_resources(vms, metrics_data, vc_metrics, trend_data)
                    resp.synced_at = updated_at
                    response_cache.put(f"resources:{period_days}", resp)
                    warmed += 1
                except Exception:
                    log.warning("Pre-warm resources:%d failed", period_days, exc_info=True)

    except Exception:
        log.warning("Response cache pre-warm failed", exc_info=True)
    else:
        elapsed = asyncio.get_event_loop().time() - t0
        log.info("Response cache pre-warmed: %d keys in %.1fs", warmed, elapsed)


async def sync_all(force_metadata: bool = False) -> dict:
    """Run one sync cycle.

    force_metadata=True  — always re-fetch CMDB/Zabbix/vCenter inventory
                           (used when the user clicks "Оновити дані").
    force_metadata=False — re-fetch inventory only if cached copy is older
                           than _METADATA_TTL_SECONDS; otherwise load from
                           cache and only update metric_hourly (fast path).
    """
    global _in_progress
    if _in_progress:
        return {"status": "already_running"}

    _in_progress = True
    try:
        age = _metadata_age_seconds()
        do_metadata = force_metadata or age > _METADATA_TTL_SECONDS

        if do_metadata:
            (
                vms, clusters, zabbix_hosts, vcenter_vms, vcenter_hosts, vcenter_cluster_storage,
                physical_servers,
                ci_applications, ci_it_services, ci_db_instances, ci_storage,
                ci_network_devices, ci_pbx,
            ) = await asyncio.gather(
                jira_client.get_all_vms(),
                jira_client.get_all_clusters(),
                zabbix_client.get_all_hosts(),
                vcenter_client.list_vms(),
                vcenter_client.list_hosts(),
                vcenter_client.list_cluster_storage(),
                jira_client.get_all_physical_servers(),
                jira_client.get_objects_minimal([settings.jira_application_type_id]),
                jira_client.get_objects_minimal([settings.jira_it_service_type_id]),
                jira_client.get_objects_minimal([settings.jira_db_instance_type_id]),
                jira_client.get_objects_minimal([settings.jira_storage_type_id]),
                jira_client.get_objects_minimal(settings.network_device_type_id_list()),
                jira_client.get_objects_minimal(settings.pbx_type_id_list()),
            )

            zabbix_index = analyzer.build_zabbix_index(zabbix_hosts)

            vm_hostids: dict[str, str] = {}
            for vm in vms:
                zhost = analyzer.match_zabbix_host(vm, zabbix_index)
                if zhost:
                    vm_hostids[vm["name"]] = zhost["hostid"]

            phys_hostids: dict[str, str] = {}
            for srv in physical_servers:
                zhost = analyzer.match_zabbix_host(srv, zabbix_index)
                if zhost:
                    phys_hostids[srv["name"]] = zhost["hostid"]

            vcenter_index = analyzer.build_vcenter_index(vcenter_vms)
            ambiguous_keys, ambiguous_ips = analyzer.find_ambiguous_identifiers(vms)
            vm_moids: dict[str, str] = {}
            for vm in vms:
                vcvm = analyzer.match_vcenter_vm(vm, vcenter_index, ambiguous_keys, ambiguous_ips)
                if vcvm:
                    vm_moids[vm["name"]] = vcvm["moid"]

            # vm_name → host_moid (where VM is currently running in vCenter)
            vc_by_moid = {v["moid"]: v for v in vcenter_vms}
            vm_host_map: dict[str, str] = {}
            for vm_name, vm_moid in vm_moids.items():
                host_moid = vc_by_moid.get(vm_moid, {}).get("runtime_host")
                if host_moid:
                    vm_host_map[vm_name] = host_moid

            # Enrich VMs: fill missing cluster from vCenter host data
            if vcenter_hosts and vm_host_map:
                vms = _enrich_vm_clusters(vms, vm_host_map, vcenter_hosts)

            # Split by decommissioned status — decommissioned CIs are stored separately
            # and excluded from all standard reports
            active_vms   = [v for v in vms             if v.get("status") not in _DECOMMISSIONED_STATUSES]
            decomm_vms   = [v for v in vms             if v.get("status") in _DECOMMISSIONED_STATUSES]
            active_phys  = [p for p in physical_servers if p.get("status") not in _DECOMMISSIONED_STATUSES]
            decomm_phys  = [p for p in physical_servers if p.get("status") in _DECOMMISSIONED_STATUSES]

            # Track CMDB changes vs previous snapshot (ALL CIs, including decommissioned)
            cmdb_tracker.update("vm",             vms)
            cmdb_tracker.update("physical",       physical_servers)
            cmdb_tracker.update("cluster",        clusters)
            cmdb_tracker.update("application",    ci_applications)
            cmdb_tracker.update("it_service",     ci_it_services)
            cmdb_tracker.update("db_instance",    ci_db_instances)
            cmdb_tracker.update("storage",        ci_storage)
            cmdb_tracker.update("network_device", ci_network_devices)
            cmdb_tracker.update("pbx",            ci_pbx)

            # Coverage tracks only active CIs (decommissioned don't need monitoring)
            active_vm_names   = {v["name"] for v in active_vms}
            active_phys_names = {p["name"] for p in active_phys}
            cmdb_tracker.record_coverage(
                vm_total=len(active_vms),
                vm_monitored=sum(1 for n in vm_hostids if n in active_vm_names),
                phys_total=len(active_phys),
                phys_monitored=sum(1 for n in phys_hostids if n in active_phys_names),
            )

            db.set("vms", active_vms)
            await asyncio.to_thread(_track_vm_config_changes, active_vms)
            db.set("decommissioned_vms", decomm_vms)
            db.set("clusters", clusters)
            db.set("zabbix_hosts", zabbix_hosts)
            db.set("vm_hostid_map", vm_hostids)
            # Don't overwrite vCenter caches with empty data on transient vCenter failures
            if vcenter_vms:
                db.set("vm_moid_map", vm_moids)
                db.set("vcenter_vms", vcenter_vms)
                db.set("vm_host_map", vm_host_map)
            else:
                log.warning("vCenter list_vms returned empty — keeping previous vm_moid_map/vcenter_vms in cache")
            if vcenter_hosts:
                db.set("vcenter_hosts", vcenter_hosts)
            else:
                log.warning("vCenter list_hosts returned empty — keeping previous vcenter_hosts in cache")
            if vcenter_cluster_storage:
                db.set("vcenter_cluster_storage", vcenter_cluster_storage)
            else:
                log.warning("vCenter list_cluster_storage returned empty — keeping previous in cache")
            db.set("physical_servers", active_phys)
            db.set("decommissioned_physical_servers", decomm_phys)
            db.set("phys_hostid_map", phys_hostids)

            log.info(
                "Metadata refresh: %d VMs (%d decomm), %d clusters, %d Zabbix hosts, "
                "%d VM→Zabbix, %d VM→vCenter, %d vCenter hosts, %d VM→host, "
                "%d phys (%d decomm), %d phys→Zabbix, %d VC cluster storage",
                len(active_vms), len(decomm_vms), len(clusters), len(zabbix_hosts),
                len(vm_hostids), len(vm_moids), len(vcenter_hosts), len(vm_host_map),
                len(active_phys), len(decomm_phys), len(phys_hostids), len(vcenter_cluster_storage),
            )
        else:
            # Cache hit — skip all Jira/Zabbix/vCenter inventory calls.
            # Only metric_hourly will be updated below.
            vms = db.get("vms")[0]  # type: ignore[index]
            vm_hostids = db.get("vm_hostid_map")[0]  # type: ignore[index]
            _phys = db.get("phys_hostid_map")
            phys_hostids = _phys[0] if _phys else {}
            _moids = db.get("vm_moid_map")
            vm_moids = _moids[0] if _moids else {}
            _vm_host = db.get("vm_host_map")
            vm_host_map = _vm_host[0] if _vm_host else {}
            vcenter_hosts = []
            vcenter_vms = []  # point-in-time disk sample skipped; perf still runs
            log.info(
                "Metadata cache hit (age %.1fh < %.0fh TTL) — incremental metric sync only",
                age / 3600, _METADATA_TTL_SECONDS / 3600,
            )

        all_hostids = list(set(list(vm_hostids.values()) + list(phys_hostids.values())))
        await _sync_metrics(all_hostids)
        await _sync_vcenter_metrics(vm_moids, vcenter_vms)

        log.info(
            "Sync done: metadata_refreshed=%s, %d Zabbix hosts, %d vCenter VMs",
            do_metadata, len(all_hostids), len(vm_moids),
        )
        response_cache.clear()
        await _prewarm_response_cache()
        return {
            "status": "ok",
            "metadata_refreshed": do_metadata,
            "vms": len(vms),
            "matched": len(vm_hostids),
            "vcenter_matched": len(vm_moids),
        }
    except Exception:
        log.exception("Sync failed")
        raise
    finally:
        _in_progress = False
