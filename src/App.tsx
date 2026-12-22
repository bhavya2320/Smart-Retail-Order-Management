import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext.tsx';
import { AuthScreen } from './components/AuthScreen.tsx';
import { SplashScreen } from './components/SplashScreen.tsx';
import { AppShell, type NavKey } from './components/AppShell.tsx';
import { TableSkeleton } from './components/ui.tsx';

const DashboardView = lazy(() => import('./views/DashboardView.tsx').then((m) => ({ default: m.DashboardView })));
const ProductsView = lazy(() => import('./views/ProductsView.tsx').then((m) => ({ default: m.ProductsView })));
const InventoryView = lazy(() => import('./views/InventoryView.tsx').then((m) => ({ default: m.InventoryView })));
const CustomersView = lazy(() => import('./views/CustomersView.tsx').then((m) => ({ default: m.CustomersView })));
const OrdersView = lazy(() => import('./views/OrdersView.tsx').then((m) => ({ default: m.OrdersView })));
const FulfillmentView = lazy(() => import('./views/FulfillmentView.tsx').then((m) => ({ default: m.FulfillmentView })));
const ReturnsView = lazy(() => import('./views/ReturnsView.tsx').then((m) => ({ default: m.ReturnsView })));
const ReportsView = lazy(() =>
  import('./views/ReportsAndAdminViews.tsx').then((m) => ({ default: m.ReportsView }))
);
const NotificationsView = lazy(() =>
  import('./views/ReportsAndAdminViews.tsx').then((m) => ({ default: m.NotificationsView }))
);
const TeamView = lazy(() => import('./views/ReportsAndAdminViews.tsx').then((m) => ({ default: m.TeamView })));
const AdminView = lazy(() => import('./views/ReportsAndAdminViews.tsx').then((m) => ({ default: m.AdminView })));
const ApiDocsView = lazy(() => import('./views/ReportsAndAdminViews.tsx').then((m) => ({ default: m.ApiDocsView })));
const SettingsView = lazy(() => import('./views/ReportsAndAdminViews.tsx').then((m) => ({ default: m.SettingsView })));
const DemoExplorerView = lazy(() =>
  import('./views/DemoExplorerView.tsx').then((m) => ({ default: m.DemoExplorerView }))
);

const PATH_TO_NAV: Record<string, NavKey> = {
  '/': 'overview',
  '/overview': 'overview',
  '/dashboard': 'overview',
  '/products': 'products',
  '/inventory': 'inventory',
  '/customers': 'customers',
  '/orders': 'orders',
  '/fulfillment': 'fulfillment',
  '/deliveries': 'deliveries',
  '/returns': 'returns',
  '/reports': 'reports',
  '/team': 'team',
  '/admin': 'admin',
  '/demo-explorer': 'demo-explorer',
  '/settings': 'settings',
  '/notifications': 'notifications',
  '/api-docs': 'api-docs',
};

const NAV_TO_PATH: Record<NavKey, string> = {
  overview: '/',
  products: '/products',
  inventory: '/inventory',
  customers: '/customers',
  orders: '/orders',
  fulfillment: '/fulfillment',
  deliveries: '/deliveries',
  returns: '/returns',
  reports: '/reports',
  team: '/team',
  admin: '/admin',
  'demo-explorer': '/demo-explorer',
  settings: '/settings',
  notifications: '/notifications',
  'api-docs': '/api-docs',
};

function readRoute(): { pathname: string; nav: NavKey } {
  const raw = window.location.pathname.replace(/\/+$/, '') || '/';
  return { pathname: raw, nav: PATH_TO_NAV[raw] || 'overview' };
}

function Workspace() {
  const { user, bootstrapping } = useAuth();
  const [routeState, setRouteState] = useState<{ pathname: string; nav: NavKey }>(readRoute);
  const [pendingOrderId, setPendingOrderId] = useState<string | null>(null);
  const [pendingCreateOrder, setPendingCreateOrder] = useState(false);

  useEffect(() => {
    const onPopState = () => setRouteState(readRoute());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((next: NavKey) => {
    const targetPath = NAV_TO_PATH[next];
    if (window.location.pathname !== targetPath) {
      window.history.pushState(null, '', targetPath);
    }
    setRouteState({ pathname: targetPath, nav: next });
  }, []);

  const pushPath = useCallback((path: string) => {
    if (window.location.pathname !== path) {
      window.history.pushState(null, '', path);
    }
    setRouteState({ pathname: path, nav: PATH_TO_NAV[path] || 'overview' });
  }, []);

  if (bootstrapping) {
    return (
      <div className="min-h-screen bg-canvas flex flex-col items-center justify-center gap-4 px-4">
        <img
          src="/brand/vyaparmitra-icon.png"
          alt="VyaparMitra"
          className="brand-logo h-14 w-auto animate-pulse"
        />
        <p className="text-[13.5px] text-ink-secondary font-medium">Loading VyaparMitra…</p>
      </div>
    );
  }

  if (!user) {
    const isRegister = routeState.pathname === '/register';
    const isAdminAttempt = routeState.pathname === '/admin';
    return (
      <AuthScreen
        initialMode={isRegister ? 'register' : 'login'}
        onModeChange={(nextMode) => pushPath(nextMode === 'register' ? '/register' : '/login')}
        notice={isAdminAttempt ? 'Please sign in with an owner account to access Administration.' : undefined}
      />
    );
  }

  const active = routeState.nav;

  const openOrder = (orderId: string) => {
    setPendingOrderId(orderId);
    navigate('orders');
  };

  const quickCreateOrder = () => {
    setPendingCreateOrder(true);
    navigate('orders');
  };

  return (
    <AppShell active={active} onNavigate={navigate}>
      <Suspense fallback={<TableSkeleton rows={6} />}>
        {active === 'overview' && (
          <DashboardView
            onNavigate={navigate}
            onOpenOrder={openOrder}
            onQuickCreateOrder={quickCreateOrder}
          />
        )}
        {active === 'orders' && (
          <OrdersView
            externalOrderId={pendingOrderId}
            clearExternalOrderId={() => setPendingOrderId(null)}
            externalCreateOpen={pendingCreateOrder}
            clearExternalCreateOpen={() => setPendingCreateOrder(false)}
          />
        )}
        {active === 'fulfillment' && <FulfillmentView initialTab="picking" />}
        {active === 'deliveries' && <FulfillmentView initialTab="dispatch" />}
        {active === 'returns' && <ReturnsView />}
        {active === 'products' && <ProductsView />}
        {active === 'inventory' && <InventoryView />}
        {active === 'customers' && <CustomersView onOpenOrder={openOrder} />}
        {active === 'reports' && <ReportsView />}
        {active === 'notifications' && <NotificationsView />}
        {active === 'team' && <TeamView />}
        {active === 'admin' && <AdminView onNavigate={navigate} />}
        {active === 'demo-explorer' && <DemoExplorerView onSwitched={() => navigate('overview')} />}
        {active === 'api-docs' && <ApiDocsView />}
        {active === 'settings' && <SettingsView onNavigate={navigate} />}
      </Suspense>
    </AppShell>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <SplashScreen />
      <Workspace />
    </AuthProvider>
  );
}
