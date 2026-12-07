import { useEffect, useRef, useState } from "react";
import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";

const NAV_TREE = [
  { id: "dashboard", label: "Дашборд", items: [] },
  {
    id: "cmdb", label: "CMDB & Інвентар",
    items: [
      { id: "nav.comparison",        label: "CMDB vs Zabbix" },
      { id: "nav.cmdb-vcenter",      label: "CMDB vs vCenter" },
      { id: "nav.vcenter-new-vms",   label: "Нові ВМ з vCenter" },
      { id: "nav.cmdb-stats",        label: "Зміни CMDB" },
      { id: "nav.cmdb-completeness", label: "Completeness" },
      { id: "nav.applications",      label: "Застосунки & ІТ-сервіси" },
      { id: "nav.network-inventory", label: "Мережевий інвентар" },
      { id: "nav.server-rooms",      label: "Серверні кімнати" },
      { id: "nav.infra-growth",      label: "Зростання інфра." },
      { id: "nav.jira-ci-links",     label: "CI в задачах Jira" },
    ],
  },
  {
    id: "resources", label: "Ресурси",
    items: [
      { id: "nav.resources",         label: "Ресурси ВМ" },
      { id: "nav.physical-servers",  label: "Фіз. сервери" },
      { id: "nav.clusters",          label: "Кластери" },
      { id: "nav.rightsizing",       label: "Rightsizing" },
      { id: "nav.disk-analytics",    label: "Диски / Аналітика" },
      { id: "nav.disk-forecast",     label: "Диски / Прогноз" },
      { id: "nav.capacity",          label: "Capacity Plan" },
      { id: "nav.vm-snapshots",      label: "VM Snapshots" },
      { id: "nav.datastores",        label: "Datastores" },
      { id: "nav.vm-age",            label: "Вік VM" },
      { id: "nav.host-distribution", label: "Розподіл по хостах" },
      { id: "nav.power-state",       label: "Power State" },
    ],
  },
  {
    id: "monitoring", label: "Моніторинг",
    items: [
      { id: "nav.problems",            label: "Проблеми ВМ" },
      { id: "nav.zabbix-problems",     label: "Zabbix Проблеми" },
      { id: "nav.zabbix-trends",       label: "Zabbix Тренди" },
      { id: "nav.network",             label: "Мережа / Проблеми" },
      { id: "nav.vcenter",             label: "vCenter Health" },
      { id: "nav.uptime",              label: "Аптайм ВМ" },
      { id: "nav.monitoring-coverage", label: "Покриття монітор." },
      { id: "nav.backup-coverage",     label: "Backup Coverage" },
    ],
  },
  {
    id: "security", label: "Безпека",
    items: [
      { id: "nav.security",       label: "Безпека" },
      { id: "nav.os-report",      label: "Операційні ОС" },
      { id: "nav.zombie-servers", label: "Зомбі-сервери" },
      { id: "nav.license-report", label: "Ліцензії WS" },
      { id: "nav.vuln-scanner",   label: "CVE Scanner" },
    ],
  },
  {
    id: "lifecycle", label: "Зміни & Lifecycle",
    items: [
      { id: "nav.vm-changes",    label: "Зміни VM" },
      { id: "nav.vm-migrations", label: "Міграції VM" },
      { id: "nav.decommission",  label: "Виведення ВМ" },
      { id: "nav.decommissioned",label: "Виведені з екс." },
    ],
  },
  {
    id: "topology", label: "Топологія",
    items: [
      { id: "nav.topology", label: "Топологія" },
    ],
  },
];

interface Props {
  onClose: () => void;
}

export default function NavSettingsModal({ onClose }: Props) {
  const { user, refreshNav } = useAuth();
  const [saving, setSaving] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handler(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    }
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [onClose]);

  async function toggle(sectionId: string, currentlyVisible: boolean) {
    setSaving(sectionId);
    try {
      await api.userSetNav(sectionId, !currentlyVisible);
      await refreshNav();
    } catch { /* ignore */ }
    setSaving(null);
  }

  function toggleExpand(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  return (
    <div
      ref={ref}
      className="absolute bottom-12 left-2 right-2 z-50 bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 rounded-xl shadow-xl max-h-[70vh] overflow-y-auto"
    >
      <p className="text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase tracking-wide px-3 pt-3 pb-1.5">
        Розділи меню
      </p>
      <div className="pb-2">
        {NAV_TREE.map(({ id, label, items }) => {
          const groupVisible = user?.nav[id] !== false;
          const isSavingGroup = saving === id;
          const isExpanded = expanded.has(id);

          return (
            <div key={id}>
              {/* Group row */}
              <div className="flex items-center gap-1 px-2 py-1 hover:bg-gray-50 dark:hover:bg-slate-800">
                <input
                  type="checkbox"
                  checked={groupVisible}
                  disabled={!!saving}
                  onChange={() => toggle(id, groupVisible)}
                  className="w-3.5 h-3.5 accent-blue-600 flex-shrink-0"
                />
                <span
                  className={`flex-1 text-sm font-medium cursor-pointer select-none ${
                    groupVisible ? "text-gray-800 dark:text-slate-200" : "text-gray-400 dark:text-slate-500 line-through"
                  }`}
                  onClick={() => items.length > 0 && toggleExpand(id)}
                >
                  {label}
                </span>
                {isSavingGroup && <span className="text-[10px] text-gray-400">...</span>}
                {items.length > 0 && (
                  <button
                    onClick={() => toggleExpand(id)}
                    className="text-[10px] text-gray-400 w-4 text-center"
                  >
                    {isExpanded ? "▾" : "▸"}
                  </button>
                )}
              </div>

              {/* Sub-items */}
              {isExpanded && items.length > 0 && (
                <div className="ml-5 border-l border-gray-100 dark:border-slate-700 pl-1 mb-0.5">
                  {items.map(({ id: itemId, label: itemLabel }) => {
                    const itemVisible = user?.nav[itemId] !== false;
                    const isSavingItem = saving === itemId;
                    return (
                      <label
                        key={itemId}
                        className="flex items-center gap-2 px-2 py-1 rounded cursor-pointer hover:bg-gray-50 dark:hover:bg-slate-800 transition-colors"
                      >
                        <input
                          type="checkbox"
                          checked={itemVisible}
                          disabled={!!saving}
                          onChange={() => toggle(itemId, itemVisible)}
                          className="w-3 h-3 accent-blue-600 flex-shrink-0"
                        />
                        <span className={`text-xs ${itemVisible ? "text-gray-700 dark:text-slate-300" : "text-gray-400 dark:text-slate-500 line-through"}`}>
                          {itemLabel}
                        </span>
                        {isSavingItem && <span className="ml-auto text-[10px] text-gray-400">...</span>}
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
