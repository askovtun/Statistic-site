import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api import (
    applications, backup_coverage, capacity, clusters, cmdb_completeness, cmdb_stats,
    cmdb_vcenter, comparison, datastores, decommission, decommissioned, disk_analytics,
    disk_forecast, fleet_trends, host_distribution, infra_growth, jira_ci_links,
    license_report, monitoring_coverage, network_channels, network_inventory, os_report,
    physical_servers, power_state, resources, security, server_rooms, sync, topology,
    uptime, vcenter, vcenter_new_vms, vm_age, vm_changes, vm_migrations, vuln_scan,
    zabbix_problems, zabbix_trends, zombie_servers,
    auth as auth_router, admin as admin_router,
)
from app.config import settings
from app.services import sync_service, auth_service, db as db_service

log = logging.getLogger(__name__)

SYNC_INTERVAL_SECONDS = 4 * 3600


async def _periodic_sync_loop():
    while True:
        try:
            await sync_service.sync_all()
        except Exception:
            log.exception("Periodic sync failed")
        await asyncio.sleep(SYNC_INTERVAL_SECONDS)


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Ensure configured admin users exist in the DB
    if settings.admin_users_list():
        db_service.auth_ensure_admins(settings.admin_users_list())
    task = asyncio.create_task(_periodic_sync_loop())
    yield
    task.cancel()


app = FastAPI(
    title="Statistic-site API",
    description="Infrastructure analytics: CMDB vs Zabbix comparison, VM resource analysis, cluster optimization",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list(),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

_AUTH_SKIP = ("/api/auth/login", "/api/auth/logout", "/api/health")


@app.middleware("http")
async def jwt_middleware(request: Request, call_next):
    """Validate JWT for all /api/* routes when auth is enabled."""
    if not settings.auth_enabled:
        request.state.username = "anonymous"
        return await call_next(request)

    path = request.url.path
    if any(path.startswith(p) for p in _AUTH_SKIP):
        return await call_next(request)

    auth_header = request.headers.get("Authorization", "")
    if not auth_header.startswith("Bearer "):
        return JSONResponse(status_code=401, content={"detail": "Not authenticated"})

    token = auth_header[7:]
    username = auth_service.decode_token(token, settings.jwt_secret)
    if not username:
        return JSONResponse(status_code=401, content={"detail": "Token expired or invalid"})

    if not db_service.auth_is_allowed(username):
        return JSONResponse(status_code=403, content={"detail": "Access denied"})

    request.state.username = username
    return await call_next(request)

app.include_router(auth_router.router, prefix="/api")
app.include_router(admin_router.router, prefix="/api")
app.include_router(comparison.router, prefix="/api")
app.include_router(resources.router, prefix="/api")
app.include_router(clusters.router, prefix="/api")
app.include_router(physical_servers.router, prefix="/api")
app.include_router(sync.router, prefix="/api")
app.include_router(vcenter.router, prefix="/api")
app.include_router(zabbix_problems.router, prefix="/api")
app.include_router(os_report.router, prefix="/api")
app.include_router(cmdb_stats.router, prefix="/api")
app.include_router(uptime.router, prefix="/api")
app.include_router(decommission.router, prefix="/api")
app.include_router(decommissioned.router, prefix="/api")
app.include_router(monitoring_coverage.router, prefix="/api")
app.include_router(capacity.router, prefix="/api")
app.include_router(security.router, prefix="/api")
app.include_router(vm_changes.router, prefix="/api")
app.include_router(topology.router, prefix="/api")
app.include_router(cmdb_vcenter.router, prefix="/api")
app.include_router(zombie_servers.router, prefix="/api")
app.include_router(disk_forecast.router, prefix="/api")
app.include_router(disk_analytics.router, prefix="/api")
app.include_router(network_channels.router, prefix="/api")
app.include_router(vcenter_new_vms.router, prefix="/api")
app.include_router(license_report.router, prefix="/api")
app.include_router(fleet_trends.router, prefix="/api")
app.include_router(vm_migrations.router, prefix="/api")
app.include_router(vuln_scan.router, prefix="/api")
app.include_router(zabbix_trends.router, prefix="/api")
app.include_router(cmdb_completeness.router, prefix="/api")
app.include_router(power_state.router, prefix="/api")
app.include_router(infra_growth.router, prefix="/api")
app.include_router(vm_age.router, prefix="/api")
app.include_router(host_distribution.router, prefix="/api")
app.include_router(applications.router, prefix="/api")
app.include_router(network_inventory.router, prefix="/api")
app.include_router(server_rooms.router, prefix="/api")
app.include_router(backup_coverage.router, prefix="/api")
app.include_router(datastores.router, prefix="/api")
app.include_router(jira_ci_links.router, prefix="/api")


@app.get("/api/health", tags=["health"])
async def health():
    return {"status": "ok"}
