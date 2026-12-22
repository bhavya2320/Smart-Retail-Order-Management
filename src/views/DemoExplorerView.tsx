import { useCallback, useEffect, useState } from 'react';
import { ArrowRight, RefreshCw, ShieldCheck, Store, Users } from 'lucide-react';
import type { UserRole } from '../../shared/types.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { apiRequest } from '../lib/api.ts';
import { btnPrimary, btnSecondary, EmptyState, PageHeader, TableSkeleton } from '../components/ui.tsx';

interface ExplorerStore {
  id: string;
  name: string;
  code: string;
  city: string;
  state: string;
  locale: string;
  scenario: string;
  description: string;
  usersByRole: { owner: number; sales: number; dispatch: number };
  accounts: Array<{ role: UserRole; label: string; name: string; email: string }>;
  counts: {
    users: number;
    categories: number;
    subcategories: number;
    products: number;
    variants: number;
    customers: number;
    orders: number;
    lowStockCount: number;
    outOfStockCount: number;
    pendingFulfillment: number;
    cancelledOrders: number;
    deliveredOrders: number;
    returns: number;
    refunds: number;
    repeatTemplates: number;
  };
}

interface ExplorerResponse {
  seedMeta: { seedBatchId: string; version: number; completedAt: string } | null;
  environment: string;
  stores: ExplorerStore[];
}

export function DemoExplorerView({ onSwitched }: { onSwitched: () => void }) {
  const { user, shop, demoLogin, demoLoginEnabled, toast } = useAuth();
  const [data, setData] = useState<ExplorerResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [switchingKey, setSwitchingKey] = useState<string | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<ExplorerResponse>('/admin/demo-explorer');
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Demo Data Explorer.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (demoLoginEnabled) load();
    else setLoading(false);
  }, [demoLoginEnabled, load]);

  const handleSwitch = async (store: ExplorerStore, role: UserRole) => {
    const key = `${store.id}:${role}`;
    setSwitchingKey(key);
    try {
      await demoLogin(role, store.id);
      toast('success', `Switched to ${store.name}`, `Signed in as ${role} via real session authentication.`);
      onSwitched();
    } catch (err) {
      toast('error', 'Switch failed', err instanceof Error ? err.message : 'Could not switch workspace.');
    } finally {
      setSwitchingKey(null);
    }
  };

  if (!demoLoginEnabled) {
    return (
      <div className="space-y-6">
        <PageHeader title="Demo Data Explorer" subtitle="Development-only store explorer." />
        <EmptyState
          title="Disabled in production"
          description="The Demo Data Explorer and quick workspace switching are only available in development and testing environments."
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Demo Data Explorer"
        subtitle={
          data?.seedMeta
            ? `Development-only overview of ${data.stores.length} seeded Indian stores (${data.seedMeta.seedBatchId}).`
            : 'Inspect all seeded Indian stores and switch authenticated sessions by store and role.'
        }
        actions={
          <button type="button" onClick={load} className={btnSecondary} disabled={loading}>
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        }
      />

      <div className="bg-surface border border-line rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-[13px]">
        <div className="flex items-center gap-2 text-ink">
          <ShieldCheck className="w-4 h-4 text-accent shrink-0" />
          <span>
            Active session: <strong className="font-semibold">{shop?.name}</strong> · {user?.name} ({user?.role})
          </span>
        </div>
        <span className="text-[12px] text-ink-secondary">
          Switching creates a real authenticated JWT + refresh cookie session.
        </span>
      </div>

      {error && (
        <div className="px-4 py-3 text-[13px] text-red-700 dark:text-red-300 bg-red-50/70 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 rounded-md">
          {error}
        </div>
      )}

      {loading ? (
        <div className="bg-surface border border-line rounded-lg p-5">
          <TableSkeleton rows={5} />
        </div>
      ) : !data || data.stores.length === 0 ? (
        <EmptyState title="No demo stores found" description="Run npm run db:seed:reset to populate the five Indian demo stores." />
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
          {data.stores.map((store) => {
            const isCurrentStore = shop?.id === store.id;
            return (
              <section
                key={store.id}
                className={`bg-surface border rounded-lg p-5 flex flex-col gap-4 ${
                  isCurrentStore ? 'border-accent' : 'border-line'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Store className="w-4 h-4 text-accent shrink-0" />
                      <h2 className="text-[16px] font-semibold text-ink">{store.name}</h2>
                      <span className="font-mono text-[11px] text-ink-secondary border border-line px-1.5 py-0.5 rounded">
                        {store.code}
                      </span>
                      {isCurrentStore && (
                        <span className="text-[11px] font-medium text-accent bg-accent-soft px-2 py-0.5 rounded">
                          Active
                        </span>
                      )}
                    </div>
                    <p className="text-[12.5px] font-medium text-accent mt-1">
                      {store.scenario} · {store.city}, {store.state}
                    </p>
                    <p className="text-[13px] text-ink-secondary mt-1.5 leading-relaxed">
                      {store.description}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-line">
                  <div>
                    <p className="text-[11.5px] text-ink-secondary">Products / SKUs</p>
                    <p className="text-[15px] font-semibold text-ink tabular-nums">
                      {store.counts.products} <span className="text-[12px] font-normal text-ink-secondary">/ {store.counts.variants}</span>
                    </p>
                  </div>
                  <div>
                    <p className="text-[11.5px] text-ink-secondary">Customers</p>
                    <p className="text-[15px] font-semibold text-ink tabular-nums">{store.counts.customers}</p>
                  </div>
                  <div>
                    <p className="text-[11.5px] text-ink-secondary">Orders</p>
                    <p className="text-[15px] font-semibold text-ink tabular-nums">
                      {store.counts.orders}
                      <span className="text-[11.5px] font-normal text-ink-secondary ml-1">({store.counts.cancelledOrders} canc.)</span>
                    </p>
                  </div>
                  <div>
                    <p className="text-[11.5px] text-ink-secondary">Pending Fulfill.</p>
                    <p className="text-[15px] font-semibold text-ink tabular-nums">{store.counts.pendingFulfillment}</p>
                  </div>
                  <div>
                    <p className="text-[11.5px] text-ink-secondary">Low / Zero Stock</p>
                    <p className="text-[15px] font-semibold text-ink tabular-nums">
                      <span className={store.counts.lowStockCount > 25 ? 'text-amber-700 dark:text-amber-400' : ''}>
                        {store.counts.lowStockCount}
                      </span>
                      <span className="text-[12px] font-normal text-ink-secondary"> / {store.counts.outOfStockCount}</span>
                    </p>
                  </div>
                  <div>
                    <p className="text-[11.5px] text-ink-secondary">Returns / Refunds</p>
                    <p className="text-[15px] font-semibold text-ink tabular-nums">
                      {store.counts.returns} <span className="text-[12px] font-normal text-ink-secondary">/ {store.counts.refunds}</span>
                    </p>
                  </div>
                  <div>
                    <p className="text-[11.5px] text-ink-secondary">Categories / Subs</p>
                    <p className="text-[15px] font-semibold text-ink tabular-nums">
                      {store.counts.categories} <span className="text-[12px] font-normal text-ink-secondary">/ {store.counts.subcategories}</span>
                    </p>
                  </div>
                  <div>
                    <p className="text-[11.5px] text-ink-secondary">Templates</p>
                    <p className="text-[15px] font-semibold text-ink tabular-nums">{store.counts.repeatTemplates}</p>
                  </div>
                </div>

                <div className="pt-3 border-t border-line space-y-2.5">
                  <div className="flex items-center gap-1.5 text-[12px] text-ink-secondary">
                    <Users className="w-3.5 h-3.5" />
                    <span>
                      {store.counts.users} users ({store.usersByRole.owner} owner, {store.usersByRole.sales} sales, {store.usersByRole.dispatch} dispatch)
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {store.accounts.map((acc) => {
                      const isCurrent = isCurrentStore && user?.role === acc.role;
                      const isBusy = switchingKey === `${store.id}:${acc.role}`;
                      return (
                        <button
                          key={acc.role}
                          type="button"
                          disabled={Boolean(switchingKey) || isCurrent}
                          onClick={() => handleSwitch(store, acc.role)}
                          className={isCurrent ? btnSecondary : `${btnPrimary} text-[12.5px]`}
                          title={acc.email}
                        >
                          {isBusy ? 'Switching...' : isCurrent ? `Current: ${acc.label}` : `Open as ${acc.label}`}
                          {!isCurrent && !isBusy && <ArrowRight className="w-3.5 h-3.5" />}
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11.5px] text-ink-secondary font-mono">
                    {store.accounts.map((acc) => (
                      <span key={acc.email}>
                        {acc.role}: {acc.email}
                      </span>
                    ))}
                  </div>
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
