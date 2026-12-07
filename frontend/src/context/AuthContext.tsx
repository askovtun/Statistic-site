import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { api } from "../api/client";

export interface AuthUser {
  username: string;
  is_admin: boolean;
  nav: Record<string, boolean>;
}

interface AuthState {
  user: AuthUser | null;
  token: string | null;
  loading: boolean;
  login: (username: string, password: string) => Promise<void>;
  logout: () => void;
  refreshNav: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

const TOKEN_KEY = "stat_jwt";
const USER_KEY  = "stat_user";

function loadCachedUser(): AuthUser | null {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? (JSON.parse(raw) as AuthUser) : null;
  } catch { return null; }
}

function saveCachedUser(u: AuthUser) {
  try { localStorage.setItem(USER_KEY, JSON.stringify(u)); } catch {}
}

function clearCache() {
  try { localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(USER_KEY); } catch {}
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(TOKEN_KEY));
  const [user, setUser] = useState<AuthUser | null>(() => loadCachedUser());
  const [loading, setLoading] = useState(true);

  // On mount or token change: fetch /me to validate token + refresh nav
  useEffect(() => {
    if (!token) {
      setUser(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    api.authMe(token)
      .then((me) => {
        setUser(me);
        saveCachedUser(me);
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes("401") || msg.includes("403")) {
          // Token invalid or expired — force re-login
          clearCache();
          setToken(null);
          setUser(null);
        }
        // 5xx / network error — keep cached user, do not clear token
      })
      .finally(() => setLoading(false));
  }, [token]);

  const login = async (username: string, password: string) => {
    const resp = await api.authLogin(username, password);
    localStorage.setItem(TOKEN_KEY, resp.access_token);
    setToken(resp.access_token);
    // useEffect above will call /me and populate nav + save cache
  };

  const logout = () => {
    clearCache();
    setToken(null);
    setUser(null);
  };

  const refreshNav = async () => {
    if (!token) return;
    try {
      const me = await api.authMe(token);
      setUser(me);
      saveCachedUser(me);
    } catch { /* ignore — cached user stays */ }
  };

  return (
    <AuthContext.Provider value={{ user, token, loading, login, logout, refreshNav }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
