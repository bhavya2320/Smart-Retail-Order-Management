import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Shop, User, UserRole } from '../../shared/types.ts';
import {
  apiRequest,
  setAccessToken,
  setOnSessionRefreshed,
  setOnUnauthorized,
  subscribeRealtimeEvents,
} from '../lib/api.ts';

export type ThemeMode = 'light' | 'dark';

export interface ToastMessage {
  id: string;
  tone: 'success' | 'error' | 'info';
  title: string;
  message?: string;
}

export interface DemoAccount {
  role: UserRole;
  label: string;
  name: string;
  email: string;
  password: string;
}

export interface DemoStore {
  id: string;
  name: string;
  code: string;
  city: string;
  state: string;
  scenario: string;
  description: string;
  accounts: DemoAccount[];
}

interface AuthContextValue {
  user: User | null;
  shop: Shop | null;
  bootstrapping: boolean;
  demoLoginEnabled: boolean;
  liveConnected: boolean;
  syncVersion: number;
  lastEventType: string | null;
  theme: ThemeMode;
  toggleTheme: () => void;
  login: (email: string, password: string, rememberMe?: boolean) => Promise<void>;
  register: (payload: {
    shopName: string;
    ownerName: string;
    email: string;
    password: string;
    countryCode?: string;
    phone?: string;
    phoneCountryCode?: string;
    phoneNationalNumber?: string;
    currency?: string;
    currencyManualOverride?: boolean;
    state?: string;
    gstRegistered?: boolean;
    gstin?: string;
  }) => Promise<void>;
  demoLogin: (role: UserRole, shopId?: string) => Promise<void>;
  fetchDemoAccounts: () => Promise<{ enabled: boolean; workspaceName: string; accounts: DemoAccount[]; stores: DemoStore[] }>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  triggerSync: () => void;
  toast: (tone: ToastMessage['tone'], title: string, message?: string) => void;
  toasts: ToastMessage[];
  dismissToast: (id: string) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

// Demo workspace accounts are static during a page lifetime; cache the request so
// returning to the login screen never refetches them.
let demoAccountsCache: Promise<{
  enabled: boolean;
  workspaceName: string;
  accounts: DemoAccount[];
  stores: DemoStore[];
}> | null = null;

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [shop, setShop] = useState<Shop | null>(null);
  const [bootstrapping, setBootstrapping] = useState(true);
  const [demoLoginEnabled, setDemoLoginEnabled] = useState(true);
  const [liveConnected, setLiveConnected] = useState(false);
  const [syncVersion, setSyncVersion] = useState(0);
  const [lastEventType, setLastEventType] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [theme, setTheme] = useState<ThemeMode>(() => {
    try {
      const saved = localStorage.getItem('ledgerline_theme');
      if (saved === 'dark' || saved === 'light') return saved;
    } catch {
      // ignore storage errors
    }
    return 'light';
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      localStorage.setItem('ledgerline_theme', theme);
    } catch {
      // ignore
    }
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'light' ? 'dark' : 'light'));
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const toast = useCallback((tone: ToastMessage['tone'], title: string, message?: string) => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { id, tone, title, message }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  useEffect(() => {
    setOnSessionRefreshed((payload) => {
      setUser(payload.user);
      setShop(payload.shop);
    });
    setOnUnauthorized(() => {
      setUser(null);
      setShop(null);
      setAccessToken(null);
    });
    return () => {
      setOnSessionRefreshed(null);
      setOnUnauthorized(null);
    };
  }, []);

  // Attempt silent cookie-based refresh on app boot
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const status = await apiRequest<{ demoLoginEnabled: boolean }>('/auth/demo-status', {
          skipAuthRetry: true,
        });
        if (active) setDemoLoginEnabled(Boolean(status.demoLoginEnabled));
      } catch {
        // default stays true
      }

      try {
        const data = await apiRequest<{ user: User; shop: Shop; accessToken: string }>('/auth/refresh', {
          method: 'POST',
          body: {},
          skipAuthRetry: true,
        });
        if (active && data?.accessToken) {
          setAccessToken(data.accessToken);
          setUser(data.user);
          setShop(data.shop);
        }
      } catch {
        // Not signed in yet
      } finally {
        if (active) setBootstrapping(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  // Subscribe to shop-scoped SSE real-time events once authenticated
  useEffect(() => {
    if (!user) {
      setLiveConnected(false);
      return;
    }
    const unsub = subscribeRealtimeEvents(
      (evt) => {
        setLastEventType(evt.type);
        setSyncVersion((v) => v + 1);
      },
      (connected) => setLiveConnected(connected)
    );
    return unsub;
  }, [user]);

  const login = useCallback(async (email: string, password: string, rememberMe = true) => {
    const data = await apiRequest<{ user: User; shop: Shop; accessToken: string }>('/auth/login', {
      method: 'POST',
      body: { email, password, rememberMe },
      skipAuthRetry: true,
    });
    setAccessToken(data.accessToken);
    setUser(data.user);
    setShop(data.shop);
    setSyncVersion((v) => v + 1);
  }, []);

  const register = useCallback(
    async (payload: {
      shopName: string;
      ownerName: string;
      email: string;
      password: string;
      countryCode?: string;
      phone?: string;
      phoneCountryCode?: string;
      phoneNationalNumber?: string;
      currency?: string;
      currencyManualOverride?: boolean;
      state?: string;
      gstRegistered?: boolean;
      gstin?: string;
    }) => {
      const data = await apiRequest<{ user: User; shop: Shop; accessToken: string }>('/auth/register', {
        method: 'POST',
        body: payload,
        skipAuthRetry: true,
      });
      setAccessToken(data.accessToken);
      setUser(data.user);
      setShop(data.shop);
      setSyncVersion((v) => v + 1);
    },
    []
  );

  const demoLogin = useCallback(async (role: UserRole, shopId?: string) => {
    const data = await apiRequest<{ user: User; shop: Shop; accessToken: string }>('/auth/demo-login', {
      method: 'POST',
      body: shopId ? { role, shopId } : { role },
      skipAuthRetry: true,
    });
    setAccessToken(data.accessToken);
    setUser(data.user);
    setShop(data.shop);
    setSyncVersion((v) => v + 1);
  }, []);

  const fetchDemoAccounts = useCallback(async () => {
    if (!demoAccountsCache) {
      demoAccountsCache = apiRequest<{
        enabled: boolean;
        workspaceName: string;
        accounts: DemoAccount[];
        stores: DemoStore[];
      }>('/auth/demo-accounts', { skipAuthRetry: true }).catch((err) => {
        demoAccountsCache = null;
        throw err;
      });
    }
    return demoAccountsCache;
  }, []);

  const logout = useCallback(async () => {
    try {
      await apiRequest('/auth/logout', { method: 'POST', body: {}, skipAuthRetry: true });
    } catch {
      // ignore network error on logout
    }
    setAccessToken(null);
    setUser(null);
    setShop(null);
    setLiveConnected(false);
  }, []);

  const refreshProfile = useCallback(async () => {
    const data = await apiRequest<{ user: User; shop: Shop }>('/auth/me');
    setUser(data.user);
    setShop(data.shop);
  }, []);

  const triggerSync = useCallback(() => setSyncVersion((v) => v + 1), []);

  return (
    <AuthContext.Provider
      value={{
        user,
        shop,
        bootstrapping,
        demoLoginEnabled,
        liveConnected,
        syncVersion,
        lastEventType,
        theme,
        toggleTheme,
        login,
        register,
        demoLogin,
        fetchDemoAccounts,
        logout,
        refreshProfile,
        triggerSync,
        toast,
        toasts,
        dismissToast,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
