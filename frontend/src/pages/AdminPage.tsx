import { useEffect, useRef, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { api } from "../api/client";

const NAV_TREE = [
  { id: "dashboard", label: "Дашборд", items: [] as { id: string; label: string }[] },
  { id: "cmdb", label: "CMDB & Інвентар", items: [
    { id: "nav.comparison", label: "CMDB vs Zabbix" },
    { id: "nav.cmdb-vcenter", label: "CMDB vs vCenter" },
    { id: "nav.vcenter-new-vms", label: "Нові ВМ з vCenter" },
    { id: "nav.cmdb-stats", label: "Зміни CMDB" },
    { id: "nav.cmdb-completeness", label: "Completeness" },
    { id: "nav.applications", label: "Застосунки & ІТ-сервіси" },
    { id: "nav.network-inventory", label: "Мережевий інвентар" },
    { id: "nav.server-rooms", label: "Серверні кімнати" },
    { id: "nav.infra-growth", label: "Зростання інфра." },
    { id: "nav.jira-ci-links", label: "CI в задачах Jira" },
  ]},
  { id: "resources", label: "Ресурси", items: [
    { id: "nav.resources", label: "Ресурси ВМ" },
    { id: "nav.physical-servers", label: "Фіз. сервери" },
    { id: "nav.clusters", label: "Кластери" },
    { id: "nav.rightsizing", label: "Rightsizing" },
    { id: "nav.disk-analytics", label: "Диски / Аналітика" },
    { id: "nav.disk-forecast", label: "Диски / Прогноз" },
    { id: "nav.capacity", label: "Capacity Plan" },
    { id: "nav.vm-snapshots", label: "VM Snapshots" },
    { id: "nav.datastores", label: "Datastores" },
    { id: "nav.vm-age", label: "Вік VM" },
    { id: "nav.host-distribution", label: "Розподіл по хостах" },
    { id: "nav.power-state", label: "Power State" },
  ]},
  { id: "monitoring", label: "Моніторинг", items: [
    { id: "nav.problems", label: "Проблеми ВМ" },
    { id: "nav.zabbix-problems", label: "Zabbix Проблеми" },
    { id: "nav.zabbix-trends", label: "Zabbix Тренди" },
    { id: "nav.network", label: "Мережа / Проблеми" },
    { id: "nav.vcenter", label: "vCenter Health" },
    { id: "nav.uptime", label: "Аптайм ВМ" },
    { id: "nav.monitoring-coverage", label: "Покриття монітор." },
    { id: "nav.backup-coverage", label: "Backup Coverage" },
  ]},
  { id: "security", label: "Безпека", items: [
    { id: "nav.security", label: "Безпека" },
    { id: "nav.os-report", label: "Операційні ОС" },
    { id: "nav.zombie-servers", label: "Зомбі-сервери" },
    { id: "nav.license-report", label: "Ліцензії WS" },
    { id: "nav.vuln-scanner", label: "CVE Scanner" },
  ]},
  { id: "lifecycle", label: "Зміни & Lifecycle", items: [
    { id: "nav.vm-changes", label: "Зміни VM" },
    { id: "nav.vm-migrations", label: "Міграції VM" },
    { id: "nav.decommission", label: "Виведення ВМ" },
    { id: "nav.decommissioned", label: "Виведені з екс." },
  ]},
  { id: "topology", label: "Топологія", items: [
    { id: "nav.topology", label: "Топологія" },
  ]},
];

interface User {
  username: string;
  is_admin: boolean;
  created_at: string;
}

interface NavMap {
  [section: string]: boolean;
}

export default function AdminPage() {
  const { token } = useAuth();

  const [users, setUsers] = useState<User[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(true);
  const [error, setError] = useState("");

  const [newUsername, setNewUsername] = useState("");
  const [newIsAdmin, setNewIsAdmin] = useState(false);
  const [addError, setAddError] = useState("");
  const [adding, setAdding] = useState(false);

  // AD user search / autocomplete
  const [suggestions, setSuggestions] = useState<{ username: string; display_name: string }[]>([]);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [searchTimer, setSearchTimer] = useState<ReturnType<typeof setTimeout> | null>(null);
  const suggestRef = useRef<HTMLDivElement>(null);

  const [selectedUser, setSelectedUser] = useState<string | null>(null);
  const [navMap, setNavMap] = useState<NavMap>({});
  const [navLoading, setNavLoading] = useState(false);
  const [expandedSections, setExpandedSections] = useState<Set<string>>(new Set());

  const fetchUsers = async () => {
    setLoadingUsers(true);
    try {
      const data = await api.adminGetUsers(token!);
      setUsers(data);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoadingUsers(false);
    }
  };

  useEffect(() => { fetchUsers(); }, []);

  // Close suggestions on outside click
  useEffect(() => {
    function handler(e: MouseEvent) {
      if (suggestRef.current && !suggestRef.current.contains(e.target as Node)) {
        setSuggestOpen(false);
      }
    }
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  const handleUsernameInput = (val: string) => {
    setNewUsername(val);
    if (searchTimer) clearTimeout(searchTimer);
    if (val.length < 2) { setSuggestions([]); setSuggestOpen(false); return; }
    const timer = setTimeout(async () => {
      try {
        const res = await api.adminSearchUsers(token!, val);
        setSuggestions(res);
        setSuggestOpen(res.length > 0);
      } catch { setSuggestions([]); }
    }, 300);
    setSearchTimer(timer);
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddError("");
    setAdding(true);
    try {
      await api.adminAddUser(token!, newUsername.trim().toLowerCase(), newIsAdmin);
      setNewUsername("");
      setNewIsAdmin(false);
      setSuggestions([]);
      setSuggestOpen(false);
      await fetchUsers();
    } catch (e: unknown) {
      setAddError(e instanceof Error ? e.message : String(e));
    } finally {
      setAdding(false);
    }
  };

  const handleDelete = async (username: string) => {
    if (!confirm(`Видалити користувача ${username}?`)) return;
    try {
      await api.adminDeleteUser(token!, username);
      if (selectedUser === username) setSelectedUser(null);
      await fetchUsers();
    } catch (e: unknown) {
      alert(e instanceof Error ? e.message : String(e));
    }
  };

  const handleToggleAdmin = async (username: string, cur: boolean) => {
    try {
      await api.adminSetAdmin(token!, username, !cur);
      await fetchUsers();
    } catch (e: unknown) {
      alert(e instanceof Error ? e.message : String(e));
    }
  };

  const loadNav = async (username: string) => {
    setSelectedUser(username);
    setNavLoading(true);
    try {
      const data = await api.adminGetNav(token!, username);
      setNavMap(data);
    } catch (e: unknown) {
      alert(e instanceof Error ? e.message : String(e));
    } finally {
      setNavLoading(false);
    }
  };

  const handleNavToggle = async (sectionId: string, visible: boolean) => {
    if (!selectedUser) return;
    try {
      await api.adminSetNav(token!, selectedUser, sectionId, visible);
      setNavMap((prev) => ({ ...prev, [sectionId]: visible }));
    } catch (e: unknown) {
      alert(e instanceof Error ? e.message : String(e));
    }
  };

  const handleNavReset = async () => {
    if (!selectedUser) return;
    try {
      await api.adminResetNav(token!, selectedUser);
      const data = await api.adminGetNav(token!, selectedUser);
      setNavMap(data);
    } catch (e: unknown) {
      alert(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="p-6 max-w-5xl mx-auto">
      <h1 className="text-2xl font-bold mb-6 text-gray-900 dark:text-slate-100">
        Адмін-панель
      </h1>

      {error && (
        <div className="mb-4 px-4 py-3 rounded-lg bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-400 text-sm">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Users list */}
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-gray-200 dark:border-slate-700 p-4">
          <h2 className="text-base font-semibold mb-4 text-gray-800 dark:text-slate-200">
            Користувачі ({users.length})
          </h2>

          {loadingUsers ? (
            <p className="text-sm text-gray-400">Завантаження...</p>
          ) : (
            <div className="space-y-2">
              {users.map((u) => (
                <div
                  key={u.username}
                  className={
                    "flex items-center justify-between gap-2 px-3 py-2 rounded-lg cursor-pointer transition-colors " +
                    (selectedUser === u.username
                      ? "bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-700"
                      : "bg-gray-50 dark:bg-slate-800 hover:bg-gray-100 dark:hover:bg-slate-750")
                  }
                  onClick={() => loadNav(u.username)}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-mono text-sm text-gray-900 dark:text-slate-100 truncate">
                      {u.username}
                    </span>
                    {u.is_admin && (
                      <span className="text-xs px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-400 font-medium">
                        admin
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1 flex-shrink-0">
                    <button
                      onClick={(e) => { e.stopPropagation(); handleToggleAdmin(u.username, u.is_admin); }}
                      title={u.is_admin ? "Забрати права адміна" : "Зробити адміном"}
                      className="p-1 rounded hover:bg-gray-200 dark:hover:bg-slate-700 text-xs transition"
                    >
                      {u.is_admin ? "🔒" : "🔓"}
                    </button>
                    <button
                      onClick={(e) => { e.stopPropagation(); handleDelete(u.username); }}
                      title="Видалити"
                      className="p-1 rounded hover:bg-red-100 dark:hover:bg-red-900/30 text-xs transition"
                    >
                      🗑️
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Add user */}
          <form onSubmit={handleAdd} className="mt-4 pt-4 border-t border-gray-200 dark:border-slate-700">
            <p className="text-xs font-medium text-gray-500 dark:text-slate-400 mb-2 uppercase tracking-wide">
              Додати користувача
            </p>
            <div className="flex gap-2">
              <div className="relative flex-1 min-w-0" ref={suggestRef}>
                <input
                  type="text"
                  required
                  value={newUsername}
                  onChange={(e) => handleUsernameInput(e.target.value)}
                  onFocus={() => suggestions.length > 0 && setSuggestOpen(true)}
                  placeholder="login.name"
                  autoComplete="off"
                  className="w-full px-2 py-1.5 text-sm rounded-lg border border-gray-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-gray-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                {suggestOpen && suggestions.length > 0 && (
                  <div className="absolute z-50 left-0 right-0 top-full mt-1 bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-600 rounded-lg shadow-lg max-h-48 overflow-y-auto">
                    {suggestions.map((s) => (
                      <button
                        key={s.username}
                        type="button"
                        onClick={() => {
                          setNewUsername(s.username);
                          setSuggestOpen(false);
                        }}
                        className="w-full text-left px-3 py-2 hover:bg-blue-50 dark:hover:bg-blue-900/20 transition-colors"
                      >
                        <span className="font-mono text-sm text-gray-900 dark:text-slate-100">{s.username}</span>
                        {s.display_name !== s.username && (
                          <span className="ml-2 text-xs text-gray-400 dark:text-slate-500">{s.display_name}</span>
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <label className="flex items-center gap-1 text-xs text-gray-600 dark:text-slate-400 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newIsAdmin}
                  onChange={(e) => setNewIsAdmin(e.target.checked)}
                  className="rounded"
                />
                admin
              </label>
              <button
                type="submit"
                disabled={adding}
                className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs rounded-lg transition disabled:opacity-50"
              >
                {adding ? "..." : "Додати"}
              </button>
            </div>
            {addError && (
              <p className="mt-1 text-xs text-red-600 dark:text-red-400">{addError}</p>
            )}
          </form>
        </div>

        {/* Nav visibility */}
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-gray-200 dark:border-slate-700 p-4">
          <h2 className="text-base font-semibold mb-1 text-gray-800 dark:text-slate-200">
            Розділи меню
          </h2>
          {!selectedUser ? (
            <p className="text-sm text-gray-400 dark:text-slate-500 mt-4">
              ← Оберіть користувача зліва
            </p>
          ) : (
            <>
              <div className="flex items-center justify-between mb-3">
                <p className="text-xs text-gray-500 dark:text-slate-400">
                  Видимість для <span className="font-mono font-semibold">{selectedUser}</span>
                </p>
                <button onClick={handleNavReset} className="text-xs text-blue-600 dark:text-blue-400 hover:underline">
                  Скинути все
                </button>
              </div>
              {navLoading ? (
                <p className="text-sm text-gray-400">Завантаження...</p>
              ) : (
                <div className="space-y-0.5">
                  {NAV_TREE.map(({ id, label, items }) => {
                    const groupVisible = navMap[id] !== false;
                    const isExpanded = expandedSections.has(id);
                    return (
                      <div key={id} className="rounded-lg overflow-hidden border border-gray-100 dark:border-slate-700">
                        {/* Group header */}
                        <div className="flex items-center gap-2 px-3 py-2 bg-gray-50 dark:bg-slate-800">
                          <input
                            type="checkbox"
                            checked={groupVisible}
                            onChange={(e) => handleNavToggle(id, e.target.checked)}
                            className="w-3.5 h-3.5 accent-blue-600"
                          />
                          <span
                            className={`flex-1 text-sm font-medium cursor-pointer select-none ${groupVisible ? "text-gray-800 dark:text-slate-200" : "text-gray-400 line-through"}`}
                            onClick={() => items.length > 0 && setExpandedSections((prev) => {
                              const next = new Set(prev);
                              if (next.has(id)) next.delete(id); else next.add(id);
                              return next;
                            })}
                          >
                            {label}
                          </span>
                          {items.length > 0 && (
                            <button
                              onClick={() => setExpandedSections((prev) => {
                                const next = new Set(prev);
                                if (next.has(id)) next.delete(id); else next.add(id);
                                return next;
                              })}
                              className="text-xs text-gray-400 w-5 text-center"
                            >
                              {isExpanded ? "▾" : "▸"}
                            </button>
                          )}
                        </div>
                        {/* Sub-items */}
                        {isExpanded && items.length > 0 && (
                          <div className="bg-white dark:bg-slate-900 divide-y divide-gray-50 dark:divide-slate-800">
                            {items.map(({ id: itemId, label: itemLabel }) => {
                              const itemVisible = navMap[itemId] !== false;
                              return (
                                <label
                                  key={itemId}
                                  className="flex items-center gap-2 px-4 py-1.5 cursor-pointer hover:bg-gray-50 dark:hover:bg-slate-800"
                                >
                                  <input
                                    type="checkbox"
                                    checked={itemVisible}
                                    onChange={(e) => handleNavToggle(itemId, e.target.checked)}
                                    className="w-3 h-3 accent-blue-600"
                                  />
                                  <span className={`text-xs ${itemVisible ? "text-gray-700 dark:text-slate-300" : "text-gray-400 line-through"}`}>
                                    {itemLabel}
                                  </span>
                                </label>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
