import { useEffect, useState, type ComponentType, type ReactNode } from 'react';
import {
  BarChart3,
  Bell,
  Boxes,
  ChevronLeft,
  ChevronRight,
  Database,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Package,
  RotateCcw,
  Settings,
  Shield,
  ShoppingBag,
  Sun,
  Truck,
  Users,
  Warehouse,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { apiRequest } from '../lib/api.ts';
import { AppLogo } from './ui.tsx';
import type { UserRole } from '../../shared/types.ts';

export type NavKey =
  | 'overview'
  | 'products'
  | 'inventory'
  | 'customers'
  | 'orders'
  | 'fulfillment'
  | 'deliveries'
  | 'returns'
  | 'reports'
  | 'team'
  | 'admin'
  | 'demo-explorer'
  | 'settings'
  | 'notifications'
  | 'api-docs';

interface NavItem {
  key: NavKey;
  label: string;
  group: string;
  icon: ComponentType<{ className?: string; strokeWidth?: number }>;
  roles: UserRole[];
  hideInSidebar?: boolean;
}

export const NAV_ITEMS: NavItem[] = [
  { key: 'overview', label: 'Overview', group: 'Store', icon: LayoutDashboard, roles: ['owner', 'sales', 'dispatch'] },
  { key: 'products', label: 'Products', group: 'Catalog', icon: Package, roles: ['owner', 'sales', 'dispatch'] },
  { key: 'inventory', label: 'Inventory', group: 'Catalog', icon: Boxes, roles: ['owner', 'sales', 'dispatch'] },
  { key: 'customers', label: 'Customers', group: 'Catalog', icon: Users, roles: ['owner', 'sales'] },
  { key: 'orders', label: 'Orders', group: 'Operations', icon: ShoppingBag, roles: ['owner', 'sales', 'dispatch'] },
  { key: 'fulfillment', label: 'Fulfillment', group: 'Operations', icon: Warehouse, roles: ['owner', 'dispatch', 'sales'] },
  { key: 'deliveries', label: 'Deliveries', group: 'Operations', icon: Truck, roles: ['owner', 'dispatch', 'sales'] },
  { key: 'returns', label: 'Returns', group: 'Operations', icon: RotateCcw, roles: ['owner', 'sales', 'dispatch'] },
  { key: 'reports', label: 'Reports', group: 'Management', icon: BarChart3, roles: ['owner', 'sales'] },
  { key: 'team', label: 'Team', group: 'Management', icon: Users, roles: ['owner'] },
  { key: 'admin', label: 'Admin', group: 'Management', icon: Shield, roles: ['owner'] },
  { key: 'demo-explorer', label: 'Demo Explorer', group: 'Management', icon: Database, roles: ['owner', 'sales', 'dispatch'] },
  { key: 'settings', label: 'Settings', group: 'Management', icon: Settings, roles: ['owner', 'sales', 'dispatch'] },
  { key: 'notifications', label: 'Notifications', group: 'Management', icon: Bell, roles: ['owner', 'sales', 'dispatch'], hideInSidebar: true },
  { key: 'api-docs', label: 'API Reference', group: 'Management', icon: Settings, roles: ['owner', 'sales', 'dispatch'], hideInSidebar: true },
];

export function AppShell({
  active,
  onNavigate,
  children,
}: {
  active: NavKey;
  onNavigate: (key: NavKey) => void;
  children: ReactNode;
}) {
  const { user, shop, demoLoginEnabled, theme, toggleTheme, logout, syncVersion, toasts, dismissToast } = useAuth();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);

  const sidebarItems = NAV_ITEMS.filter(
    (item) =>
      user &&
      item.roles.includes(user.role) &&
      !item.hideInSidebar &&
      (item.key !== 'demo-explorer' || demoLoginEnabled)
  );
  const groups = Array.from(new Set(sidebarItems.map((i) => i.group)));
  const currentItem = NAV_ITEMS.find((i) => i.key === active);

  useEffect(() => {
    if (!user) return;
    let mounted = true;
    apiRequest<Array<{ isRead: boolean }>>('/notifications')
      .then((list) => {
        if (mounted) setUnreadCount(list.filter((n) => !n.isRead).length);
      })
      .catch(() => undefined);
    return () => {
      mounted = false;
    };
  }, [user, syncVersion]);

  const roleLabel =
    user?.role === 'owner' ? 'Shop Owner' : user?.role === 'sales' ? 'Sales Staff' : 'Dispatch Staff';

  const mobileTabs = [
    sidebarItems.find((i) => i.key === 'overview'),
    sidebarItems.find((i) => i.key === 'orders'),
    sidebarItems.find((i) => i.key === 'fulfillment'),
    sidebarItems.find((i) => i.key === 'products'),
  ].filter(Boolean) as NavItem[];

  return (
    <div className="min-h-screen bg-canvas text-ink flex overflow-x-clip">
      {/* Desktop collapsible sidebar */}
      <aside
        className={`hidden lg:flex flex-col border-r border-line bg-surface shrink-0 transition-[width] duration-200 ease-out sticky top-0 h-screen ${
          collapsed ? 'w-[68px]' : 'w-[240px]'
        }`}
      >
        <div className="h-14 px-4 flex items-center justify-between border-b border-line shrink-0">
          {!collapsed && (
            <button
              type="button"
              onClick={() => onNavigate('overview')}
              className="inline-flex items-center gap-2.5 text-ink whitespace-nowrap cursor-pointer"
            >
              <AppLogo className="h-7 w-auto" />
              <span className="font-display text-[15.5px] font-semibold tracking-tight">VyaparMitra</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            className={`p-1.5 text-ink-secondary hover:text-ink rounded-md hover:bg-surface-muted transition-colors cursor-pointer ${
              collapsed ? 'mx-auto' : ''
            }`}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-5" aria-label="Primary navigation">
          {groups.map((group) => (
            <div key={group}>
              {!collapsed && (
                <p className="px-2.5 pb-1.5 text-[11.5px] font-medium text-ink-secondary">
                  {group}
                </p>
              )}
              <div className="space-y-0.5">
                {sidebarItems
                  .filter((i) => i.group === group)
                  .map((item) => {
                    const Icon = item.icon;
                    const isActive = active === item.key;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => onNavigate(item.key)}
                        title={collapsed ? item.label : undefined}
                        className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-[13.5px] transition-colors cursor-pointer whitespace-nowrap ${
                          isActive
                            ? 'bg-accent-soft text-accent font-medium'
                            : 'text-ink-secondary hover:text-ink hover:bg-surface-muted'
                        } ${collapsed ? 'justify-center' : ''}`}
                      >
                        <Icon className="w-4 h-4 shrink-0" strokeWidth={isActive ? 2 : 1.75} />
                        {!collapsed && <span className="truncate flex-1 text-left">{item.label}</span>}
                      </button>
                    );
                  })}
              </div>
            </div>
          ))}
        </nav>

        <div className="p-3 border-t border-line shrink-0">
          {!collapsed ? (
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[13px] font-medium text-ink truncate">{user?.name}</p>
                <p className="text-[11.5px] text-ink-secondary truncate">{roleLabel}</p>
              </div>
              <button
                type="button"
                onClick={logout}
                className="p-2 text-ink-secondary hover:text-red-600 rounded-md hover:bg-surface-muted transition-colors cursor-pointer shrink-0"
                aria-label="Sign out"
                title="Sign out"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={logout}
              className="w-full p-2 flex justify-center text-ink-secondary hover:text-red-600 rounded-md hover:bg-surface-muted transition-colors cursor-pointer"
              aria-label="Sign out"
              title="Sign out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          )}
        </div>
      </aside>

      {/* Mobile slide-over navigation */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="absolute inset-0 bg-black/40"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative w-72 max-w-[85vw] bg-surface border-r border-line h-full flex flex-col animate-drawer-in">
            <div className="h-14 px-4 flex items-center justify-between border-b border-line">
              <div className="inline-flex items-center gap-2.5">
                <AppLogo className="h-7 w-auto" />
                <span className="font-display text-[15.5px] font-semibold text-ink">VyaparMitra</span>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-2 text-ink-secondary hover:text-ink rounded-md cursor-pointer min-h-[40px] min-w-[40px] flex items-center justify-center"
                aria-label="Close navigation"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-4" aria-label="Mobile navigation">
              {groups.map((group) => (
                <div key={group}>
                  <p className="px-2.5 pb-1 text-[11.5px] font-medium text-ink-secondary">{group}</p>
                  <div className="space-y-0.5">
                    {sidebarItems
                      .filter((i) => i.group === group)
                      .map((item) => {
                        const Icon = item.icon;
                        const isActive = active === item.key;
                        return (
                          <button
                            key={item.key}
                            type="button"
                            onClick={() => {
                              onNavigate(item.key);
                              setMobileMenuOpen(false);
                            }}
                            className={`w-full flex items-center gap-3 px-2.5 py-2.5 min-h-[44px] rounded-md text-[14px] transition-colors cursor-pointer ${
                              isActive
                                ? 'bg-accent-soft text-accent font-medium'
                                : 'text-ink-secondary hover:text-ink hover:bg-surface-muted'
                            }`}
                          >
                            <Icon className="w-4 h-4 shrink-0" />
                            <span>{item.label}</span>
                          </button>
                        );
                      })}
                  </div>
                </div>
              ))}
            </nav>
            <div className="p-4 border-t border-line flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[13px] font-medium text-ink truncate">{user?.name}</p>
                <p className="text-[12px] text-ink-secondary truncate">{shop?.name} · {roleLabel}</p>
              </div>
              <button
                type="button"
                onClick={logout}
                className="p-2 text-ink-secondary hover:text-red-600 rounded-md cursor-pointer min-h-[40px] min-w-[40px] flex items-center justify-center"
                aria-label="Sign out"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main viewport column */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-14 bg-surface/95 backdrop-blur-xs border-b border-line px-4 lg:px-8 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0 text-[13.5px]">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-2 text-ink-secondary hover:text-ink rounded-md cursor-pointer min-h-[40px] min-w-[40px] flex items-center justify-center"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <span className="text-ink-secondary truncate hidden sm:inline">{shop?.name || 'VyaparMitra'}</span>
            <span className="text-ink-secondary hidden sm:inline" aria-hidden="true">/</span>
            <span className="font-medium text-ink truncate">{currentItem?.label || 'Overview'}</span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('notifications')}
              className="relative p-2 text-ink-secondary hover:text-ink rounded-md hover:bg-surface-muted transition-colors cursor-pointer min-h-[40px] min-w-[40px] flex items-center justify-center"
              aria-label={unreadCount > 0 ? `Notifications (${unreadCount} unread)` : 'Notifications'}
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute top-1.5 right-1.5 font-mono text-[9.5px] font-semibold leading-none bg-accent text-white rounded px-1 py-0.5 tabular-nums">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              className="p-2 text-ink-secondary hover:text-ink rounded-md hover:bg-surface-muted transition-colors cursor-pointer min-h-[40px] min-w-[40px] flex items-center justify-center"
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </header>

        <main className="flex-1 w-full max-w-[1380px] mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-6 pb-20 lg:pb-10 min-w-0">
          <div key={active} className="animate-page-in min-w-0">
            {children}
          </div>
        </main>

        {/* Mobile bottom navigation bar (56px height <= 15% viewport cap) */}
        <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-30 h-14 bg-surface border-t border-line grid grid-cols-5" aria-label="Quick navigation">
          {mobileTabs.map((item) => {
            const Icon = item.icon;
            const isActive = active === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onNavigate(item.key)}
                className={`flex flex-col items-center justify-center gap-0.5 text-[10.5px] font-medium cursor-pointer transition-colors min-h-[44px] ${
                  isActive ? 'text-accent' : 'text-ink-secondary'
                }`}
              >
                <Icon className="w-4 h-4" strokeWidth={isActive ? 2.1 : 1.75} />
                <span className="truncate max-w-[64px]">{item.label}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className="flex flex-col items-center justify-center gap-0.5 text-[10.5px] font-medium text-ink-secondary cursor-pointer min-h-[44px]"
          >
            <Menu className="w-4 h-4" />
            <span>More</span>
          </button>
        </nav>
      </div>

      {/* Toast stack */}
      <div className="fixed bottom-16 lg:bottom-5 right-4 z-[60] flex flex-col gap-2 w-[320px] max-w-[calc(100vw-2rem)] pointer-events-none">
        {toasts.map((t) => (
          <div
            key={t.id}
            className="pointer-events-auto animate-toast-in bg-surface border border-line rounded-lg px-4 py-3 shadow-sm flex items-start justify-between gap-3"
          >
            <div className="min-w-0">
              <p
                className={`text-[13px] font-semibold ${
                  t.tone === 'error'
                    ? 'text-red-700 dark:text-red-400'
                    : t.tone === 'success'
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-ink'
                }`}
              >
                {t.title}
              </p>
              {t.message && <p className="text-[12.5px] text-ink-secondary mt-0.5">{t.message}</p>}
            </div>
            <button
              type="button"
              onClick={() => dismissToast(t.id)}
              className="text-ink-secondary hover:text-ink cursor-pointer p-0.5"
              aria-label="Dismiss notification"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
