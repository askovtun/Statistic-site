import { useEffect, useRef, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";
import GlobalSearch from "./GlobalSearch";
import NavSettingsModal from "./NavSettingsModal";

// ── Nav structure ─────────────────────────────────────────────────────────────

type NavItem = { to: string; label: string; icon: string };
type NavGroup = { id: string; label: string; icon: string; items: NavItem[] };

const NAV_GROUPS: NavGroup[] = [
  {
    id: "cmdb",
    label: "CMDB & Інвентар",
    icon: "🗃️",
    items: [
      { to: "/comparison",       label: "CMDB vs Zabbix",    icon: "🔍" },
      { to: "/cmdb-vcenter",     label: "CMDB vs vCenter",   icon: "🔎" },
      { to: "/vcenter-new-vms",  label: "Нові ВМ з vCenter", icon: "🆕" },
      { to: "/cmdb-stats",       label: "Зміни CMDB",        icon: "📋" },
      { to: "/cmdb-completeness", label: "Completeness",     icon: "✅" },
      { to: "/applications",     label: "Застосунки & ІТ-сервіси", icon: "🧩" },
      { to: "/network-inventory", label: "Мережевий інвентар", icon: "🌐" },
      { to: "/server-rooms",     label: "Серверні кімнати",  icon: "🏢" },
      { to: "/infra-growth",     label: "Зростання інфра.",  icon: "📈" },
      { to: "/jira-ci-links",   label: "CI в задачах Jira", icon: "🔗" },
    ],
  },
  {
    id: "resources",
    label: "Ресурси",
    icon: "💻",
    items: [
      { to: "/resources",        label: "Ресурси ВМ",        icon: "💻" },
      { to: "/physical-servers", label: "Фіз. сервери",      icon: "🗄️" },
      { to: "/clusters",         label: "Кластери",           icon: "🖥️" },
      { to: "/rightsizing",      label: "Rightsizing",        icon: "⚖️" },
      { to: "/disk-analytics",   label: "Диски / Аналітика", icon: "💽" },
      { to: "/disk-forecast",    label: "Диски / Прогноз",   icon: "📈" },
      { to: "/capacity",         label: "Capacity Plan",     icon: "📐" },
      { to: "/vm-snapshots",     label: "VM Snapshots",      icon: "📸" },
      { to: "/datastores",       label: "Datastores",        icon: "💾" },
      { to: "/vm-age",           label: "Вік VM",            icon: "🕰️" },
      { to: "/host-distribution", label: "Розподіл по хостах", icon: "🖧" },
      { to: "/power-state",      label: "Power State",       icon: "⚡" },
    ],
  },
  {
    id: "monitoring",
    label: "Моніторинг",
    icon: "🔔",
    items: [
      { to: "/problems",         label: "Проблеми ВМ",        icon: "⚠️" },
      { to: "/zabbix-problems",  label: "Zabbix Проблеми",    icon: "🚨" },
      { to: "/zabbix-trends",    label: "Zabbix Тренди",      icon: "📊" },
      { to: "/network",          label: "Мережа / Проблеми",  icon: "🌐" },
      { to: "/vcenter",          label: "vCenter Health",     icon: "🏥" },
      { to: "/uptime",           label: "Аптайм ВМ",          icon: "⏱️" },
      { to: "/monitoring-coverage", label: "Покриття монітор.", icon: "📡" },
      { to: "/backup-coverage",  label: "Backup Coverage",    icon: "💿" },
    ],
  },
  {
    id: "security",
    label: "Безпека",
    icon: "🛡️",
    items: [
      { to: "/security",        label: "Безпека",            icon: "🛡️" },
      { to: "/os-report",       label: "Операційні ОС",      icon: "🖥" },
      { to: "/zombie-servers",  label: "Зомбі-сервери",      icon: "💀" },
      { to: "/license-report",  label: "Ліцензії WS",        icon: "🪪" },
      { to: "/vuln-scanner",    label: "CVE Scanner",        icon: "🔐" },
    ],
  },
  {
    id: "lifecycle",
    label: "Зміни & Lifecycle",
    icon: "🔄",
    items: [
      { to: "/vm-changes",     label: "Зміни VM",            icon: "🔄" },
      { to: "/vm-migrations",  label: "Міграції VM",         icon: "🔀" },
      { to: "/decommission",   label: "Виведення ВМ",        icon: "🗑️" },
      { to: "/decommissioned", label: "Виведені з екс.",     icon: "📴" },
    ],
  },
  {
    id: "topology",
    label: "Топологія",
    icon: "🗺️",
    items: [
      { to: "/topology", label: "Топологія", icon: "🗺️" },
    ],
  },
];

// ── Helpers ───────────────────────────────────────────────────────────────────

function formatSyncedAt(iso: string | null | undefined): string {
  if (!iso) return "ніколи";
  return new Date(iso).toLocaleString("uk-UA");
}

function SyncBadge({ syncedAt }: { syncedAt: string | null | undefined }) {
  if (!syncedAt) {
    return <span className="text-gray-400 dark:text-slate-500">Дані станом на: ніколи</span>;
  }
  const ageH = (Date.now() - new Date(syncedAt).getTime()) / 3_600_000;
  const stale = ageH > 24;
  const label = formatSyncedAt(syncedAt);
  return (
    <span className={stale ? "text-amber-600 dark:text-amber-400 font-medium" : ""}>
      {stale && <span className="mr-1" title="Дані застарілі — більше 24 год. без синхронізації">⚠️</span>}
      Дані станом на: {label}
      {stale && <span className="ml-1 text-amber-500">({Math.floor(ageH)}г тому)</span>}
    </span>
  );
}

function initDark(): boolean {
  const stored = localStorage.getItem("theme");
  if (stored === "dark") return true;
  if (stored === "light") return false;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

function loadOpenGroups(): Set<string> {
  try {
    const raw = localStorage.getItem("nav-open-groups");
    if (raw) return new Set(JSON.parse(raw) as string[]);
  } catch { /* ignore */ }
  return new Set();
}

function saveOpenGroups(s: Set<string>) {
  localStorage.setItem("nav-open-groups", JSON.stringify([...s]));
}

// ── NavGroup component ────────────────────────────────────────────────────────

function NavGroupBlock({
  group,
  open,
  onToggle,
}: {
  group: NavGroup;
  open: boolean;
  onToggle: () => void;
}) {
  const contentRef = useRef<HTMLDivElement>(null);

  return (
    <div>
      <button
        onClick={onToggle}
        className={
          "w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-semibold uppercase tracking-wide transition-colors " +
          (open
            ? "text-blue-700 dark:text-blue-400 bg-blue-50 dark:bg-blue-900/20"
            : "text-gray-500 dark:text-slate-400 hover:bg-gray-100 dark:hover:bg-slate-800 hover:text-gray-700 dark:hover:text-slate-200")
        }
      >
        <span className="flex items-center gap-2">
          <span>{group.icon}</span>
          {group.label}
        </span>
        <span className={`text-[10px] transition-transform duration-200 ${open ? "rotate-90" : ""}`}>▶</span>
      </button>

      {/* Animated height */}
      <div
        ref={contentRef}
        style={{
          maxHeight: open ? `${group.items.length * 44}px` : "0px",
          overflow: "hidden",
          transition: "max-height 200ms ease",
        }}
      >
        <div className="ml-2 mt-0.5 space-y-0.5 pb-1">
          {group.items.map(({ to, label, icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === "/"}
              className={({ isActive }) =>
                "flex items-center gap-2 pl-4 pr-2 py-1.5 rounded-lg text-sm transition-colors " +
                (isActive
                  ? "bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-400 font-medium"
                  : "text-gray-600 dark:text-slate-400 hover:bg-gray-100 dark:hover:bg-slate-800 hover:text-gray-900 dark:hover:text-slate-100")
              }
            >
              <span className="text-xs opacity-70">{icon}</span>
              {label}
            </NavLink>
          ))}
        </div>
      </div>
    </div>
  );
}

// ── Layout ────────────────────────────────────────────────────────────────────

export default function Layout() {
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user, logout } = useAuth();
  const [navSettingsOpen, setNavSettingsOpen] = useState(false);
  const [polling, setPolling] = useState(false);
  const [dark, setDark] = useState(initDark);

  // Filter nav groups based on user's visibility settings
  const visibleGroups = NAV_GROUPS.filter((g) => {
    if (!user) return true; // should not happen (ProtectedRoute), but safe
    // dashboard group is controlled by "dashboard" section id, but it's not a group — keep groups only
    const vis = user.nav[g.id];
    return vis !== false; // undefined = visible by default
  });

  const handleLogout = () => {
    logout();
    navigate("/login", { replace: true });
  };

  // Which groups are open (persisted to localStorage)
  const [openGroups, setOpenGroups] = useState<Set<string>>(() => {
    const stored = loadOpenGroups();
    const activeGroup = NAV_GROUPS.find((g) =>
      g.items.some((i) => i.to === location.pathname)
    );
    if (activeGroup) stored.add(activeGroup.id);
    return stored;
  });

  // When the route changes, ensure the active group stays open
  useEffect(() => {
    const activeGroup = NAV_GROUPS.find((g) =>
      g.items.some((i) => location.pathname === i.to || location.pathname.startsWith(i.to + "/"))
    );
    if (activeGroup) {
      setOpenGroups((prev) => {
        if (prev.has(activeGroup.id)) return prev;
        const next = new Set(prev);
        next.add(activeGroup.id);
        saveOpenGroups(next);
        return next;
      });
    }
  }, [location.pathname]);

  function toggleGroup(id: string) {
    setOpenGroups((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      saveOpenGroups(next);
      return next;
    });
  }

  useEffect(() => {
    if (dark) {
      document.documentElement.classList.add("dark");
      localStorage.setItem("theme", "dark");
    } else {
      document.documentElement.classList.remove("dark");
      localStorage.setItem("theme", "light");
    }
  }, [dark]);

  const { data: status } = useQuery({
    queryKey: ["sync-status"],
    queryFn: api.syncStatus,
    // Always poll every 8s so all users see when another user triggers sync
    refetchInterval: 8_000,
  });

  useEffect(() => {
    if (!status) return;
    if (!status.in_progress && polling) {
      setPolling(false);
      queryClient.invalidateQueries();
    }
  }, [status, polling, queryClient]);

  const handleSync = async () => {
    await api.triggerSync();
    setPolling(true);
    queryClient.invalidateQueries({ queryKey: ["sync-status"] });
  };

  return (
    <div className="flex h-screen bg-gray-50 dark:bg-slate-950 text-gray-900 dark:text-slate-100">
      <aside className="w-56 bg-white dark:bg-slate-900 border-r border-gray-200 dark:border-slate-800 flex flex-col shadow-sm flex-shrink-0 print:hidden">
        <div className="px-5 py-4 border-b border-gray-200 dark:border-slate-800 flex items-start justify-between">
          <div>
            <span className="font-bold text-lg text-blue-700 dark:text-blue-400">Statistic-site</span>
            <p className="text-xs text-gray-400 dark:text-slate-500 mt-0.5">Infrastructure Analytics</p>
          </div>
          {user?.is_admin && (
            <NavLink
              to="/admin"
              title="Адмін-панель"
              className={({ isActive }) =>
                "mt-0.5 p-1.5 rounded-lg transition-colors text-base " +
                (isActive
                  ? "bg-amber-100 dark:bg-amber-900/30 text-amber-600 dark:text-amber-400"
                  : "text-gray-400 dark:text-slate-500 hover:bg-gray-100 dark:hover:bg-slate-800 hover:text-gray-700 dark:hover:text-slate-200")
              }
            >
              ⚙️
            </NavLink>
          )}
        </div>

        <nav className="flex-1 py-2 px-2 space-y-0.5 overflow-y-auto">
          {/* Dashboard — standalone link (visible unless explicitly hidden) */}
          {user?.nav["dashboard"] !== false && (
            <NavLink
              to="/"
              end
              className={({ isActive }) =>
                "flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors " +
                (isActive
                  ? "bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-400"
                  : "text-gray-600 dark:text-slate-400 hover:bg-gray-100 dark:hover:bg-slate-800 hover:text-gray-900 dark:hover:text-slate-100")
              }
            >
              <span>📊</span>
              Дашборд
            </NavLink>
          )}

          <div className="pt-1 space-y-0.5">
            {visibleGroups.map((group) => {
              const visibleItems = group.items.filter(
                (item) => user?.nav[`nav.${item.to.slice(1)}`] !== false
              );
              if (visibleItems.length === 0) return null;
              return (
                <NavGroupBlock
                  key={group.id}
                  group={{ ...group, items: visibleItems }}
                  open={openGroups.has(group.id)}
                  onToggle={() => toggleGroup(group.id)}
                />
              );
            })}
          </div>

          {/* Help — standalone link */}
          <NavLink
            to="/help"
            className={({ isActive }) =>
              "flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors mt-1 " +
              (isActive
                ? "bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-400"
                : "text-gray-600 dark:text-slate-400 hover:bg-gray-100 dark:hover:bg-slate-800 hover:text-gray-900 dark:hover:text-slate-100")
            }
          >
            <span>📖</span>
            Довідка
          </NavLink>

        </nav>

        {/* User info + logout */}
        {user && (
          <div className="relative">
            {navSettingsOpen && (
              <NavSettingsModal onClose={() => setNavSettingsOpen(false)} />
            )}
            <div className="px-3 py-3 border-t border-gray-200 dark:border-slate-800 flex items-center gap-2">
              <div className="flex-1 min-w-0">
                <p className="text-xs font-medium text-gray-700 dark:text-slate-300 truncate">{user.username}</p>
                {user.is_admin && <p className="text-[10px] text-amber-600 dark:text-amber-400">admin</p>}
              </div>
              <button
                onClick={() => setNavSettingsOpen((v) => !v)}
                title="Налаштування меню"
                className={
                  "p-1.5 rounded-lg transition text-sm " +
                  (navSettingsOpen
                    ? "bg-blue-100 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400"
                    : "text-gray-400 hover:bg-gray-100 dark:hover:bg-slate-800 hover:text-gray-700 dark:hover:text-slate-200")
                }
              >
                🎛️
              </button>
              <button
                onClick={handleLogout}
                title="Вийти"
                className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 dark:hover:bg-slate-800 hover:text-red-500 transition text-sm"
              >
                ⏏
              </button>
            </div>
          </div>
        )}
      </aside>

      <div className="flex-1 flex flex-col overflow-hidden">
        <div className="flex items-center justify-end gap-3 px-6 py-2 border-b border-gray-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs text-gray-500 dark:text-slate-400 print:hidden">
          <GlobalSearch />
          <SyncBadge syncedAt={status?.synced_at} />
          <button
            onClick={() => setDark((d) => !d)}
            title={dark ? "Переключити на світлу тему" : "Переключити на темну тему"}
            className="w-7 h-7 flex items-center justify-center rounded-lg border border-gray-200 dark:border-slate-700 hover:bg-gray-100 dark:hover:bg-slate-800 transition text-base"
          >
            {dark ? "☀️" : "🌙"}
          </button>
          <button
            onClick={handleSync}
            disabled={status?.in_progress}
            className="px-3 py-1 rounded-lg bg-blue-600 text-white hover:bg-blue-700 transition disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {status?.in_progress ? "Синхронізація..." : "Оновити дані"}
          </button>
        </div>
        <main className="flex-1 overflow-auto bg-gray-50 dark:bg-slate-950">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
