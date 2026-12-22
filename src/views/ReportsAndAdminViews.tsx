import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { CheckCheck, Code2, Download, Plus, RefreshCw, Search, ShieldAlert, ShieldCheck } from 'lucide-react';
import type { AuditLog, NotificationItem, User, UserRole, VerificationReport } from '../../shared/types.ts';
import type { NavKey } from '../components/AppShell.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import {
  ApiError,
  apiRequest,
  downloadCsvReport,
  formatDateTime,
  formatMoney,
  humanizeLabel,
} from '../lib/api.ts';
import {
  DEFAULT_COUNTRY_CODE,
  DEFAULT_DATE_FORMAT,
  DEFAULT_GST_RATES,
  DEFAULT_LOCALE,
  DEFAULT_TIMEZONE,
  resolveCountry,
} from '../../shared/countries.ts';
import { validateGstin, validateIndianPinCode } from '../../shared/localization.ts';
import {
  CountrySelect,
  PhoneInput,
  SmartAddressForm,
  type AddressDraft,
} from '../components/LocalizationControls.tsx';
import {
  btnDanger,
  btnPrimary,
  btnSecondary,
  EmptyState,
  ErrorBanner,
  inputClass,
  labelClass,
  Modal,
  PageHeader,
  TableSkeleton,
} from '../components/ui.tsx';

export function ReportsView() {
  const { shop, toast } = useAuth();
  const currency = shop?.currency || 'INR';
  const locale = shop?.locale || DEFAULT_LOCALE;
  const [kind, setKind] = useState<'daily-sales' | 'fulfillment' | 'products'>('daily-sales');
  const [range, setRange] = useState<'7d' | '30d' | '90d' | 'all'>('30d');
  const [report, setReport] = useState<{
    title: string;
    columns: string[];
    rows: Array<Record<string, unknown>>;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setError('');
      const res = await apiRequest<{
        title: string;
        columns: string[];
        rows: Array<Record<string, unknown>>;
      }>(`/reports/${kind}?range=${range}`);
      setReport(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate report.');
    } finally {
      setLoading(false);
    }
  }, [kind, range]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleExport = async () => {
    try {
      await downloadCsvReport(kind, range);
      toast('success', 'CSV exported', `Downloaded ${kind}-${range}.csv.`);
    } catch (err) {
      toast('error', 'Export failed', err instanceof Error ? err.message : 'Error.');
    }
  };

  const moneyCols = new Set(['grossSales', 'discounts', 'tax', 'netTotal', 'totalAmount', 'revenue']);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Reports"
        subtitle="Sales, fulfillment, and product summaries with CSV export."
        actions={
          <>
            <select value={range} onChange={(e) => setRange(e.target.value as typeof range)} className={`${inputClass} w-auto`}>
              <option value="7d">Last 7 days</option>
              <option value="30d">Last 30 days</option>
              <option value="90d">Last 90 days</option>
              <option value="all">All time</option>
            </select>
            <button onClick={handleExport} className={btnPrimary}>
              <Download className="w-4 h-4" />
              Export CSV
            </button>
          </>
        }
      />

      <div className="flex items-center gap-1 p-1 bg-surface-muted rounded-md w-fit">
        {(
          [
            ['daily-sales', 'Daily sales'],
            ['fulfillment', 'Fulfillment'],
            ['products', 'Product performance'],
          ] as const
        ).map(([k, lbl]) => (
          <button
            key={k}
            onClick={() => setKind(k)}
            className={`px-3 py-1.5 text-[12.5px] font-medium rounded cursor-pointer transition-colors whitespace-nowrap ${
              kind === k ? 'bg-surface text-ink shadow-xs' : 'text-ink-secondary hover:text-ink'
            }`}
          >
            {lbl}
          </button>
        ))}
      </div>

      {error && <ErrorBanner message={error} onRetry={load} />}

      {loading ? (
        <TableSkeleton rows={6} />
      ) : !report || report.rows.length === 0 ? (
        <EmptyState title="No records in selected range" description="Expand the date range to include historical orders." />
      ) : (
        <div className="border border-line rounded-lg bg-surface">
          <div className="hidden lg:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-line text-[12px] text-ink-secondary font-medium">
                  {report.columns.map((c) => (
                    <th key={c} className={`py-3 px-4 whitespace-nowrap ${moneyCols.has(c) || c === 'orders' || c === 'unitsSold' || c === 'ordersCount' ? 'text-right' : ''}`}>
                      {humanizeLabel(c.replace(/([A-Z])/g, '_$1').toLowerCase())}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line text-[13px]">
                {report.rows.map((row, idx) => (
                  <tr key={idx}>
                    {report.columns.map((c) => {
                      const val = row[c];
                      const isMoney = moneyCols.has(c);
                      const isNum = isMoney || c === 'orders' || c === 'unitsSold' || c === 'ordersCount';
                      return (
                        <td
                          key={c}
                          className={`py-2.5 px-4 whitespace-nowrap ${isNum ? 'text-right font-mono tabular-nums text-ink' : 'text-ink-secondary'}`}
                        >
                          {isMoney ? formatMoney(Number(val), currency, locale) : String(val ?? '-')}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="lg:hidden divide-y divide-line">
            {report.rows.map((row, idx) => (
              <div key={idx} className="px-4 py-3 space-y-1">
                {report.columns.map((c, colIdx) => {
                  const val = row[c];
                  const isMoney = moneyCols.has(c);
                  const isNum = isMoney || c === 'orders' || c === 'unitsSold' || c === 'ordersCount';
                  const text = isMoney ? formatMoney(Number(val), currency, locale) : String(val ?? '-');
                  return (
                    <div key={c} className="flex items-start justify-between gap-3">
                      <span className={`text-[12px] ${colIdx === 0 ? 'font-medium text-ink' : 'text-ink-secondary'}`}>
                        {humanizeLabel(c.replace(/([A-Z])/g, '_$1').toLowerCase())}
                      </span>
                      <span
                        className={`text-right ${colIdx === 0 ? 'font-medium text-ink text-[13px]' : isNum ? 'font-mono tabular-nums text-ink text-[12.5px]' : 'text-ink-secondary text-[12.5px]'}`}
                      >
                        {text}
                      </span>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function NotificationsView() {
  const { shop, syncVersion, triggerSync, toast } = useAuth();
  const dateFormat = shop?.dateFormat || DEFAULT_DATE_FORMAT;
  const timezone = shop?.timezone || DEFAULT_TIMEZONE;
  const [items, setItems] = useState<Array<NotificationItem & { isRead: boolean }>>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const res = await apiRequest<Array<NotificationItem & { isRead: boolean }>>('/notifications');
      setItems(res);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, syncVersion]);

  const markRead = async (id: string) => {
    await apiRequest(`/notifications/${id}/read`, { method: 'POST' });
    await load();
    triggerSync();
  };

  const markAllRead = async () => {
    await apiRequest('/notifications/read-all', { method: 'POST' });
    toast('success', 'All notifications marked read');
    await load();
    triggerSync();
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Notifications"
        subtitle="Low-stock alerts, confirmed orders, delivery completions, and return activity."
        actions={
          <button onClick={markAllRead} className={btnSecondary}>
            <CheckCheck className="w-4 h-4" />
            Mark all read
          </button>
        }
      />

      {loading ? (
        <TableSkeleton rows={5} />
      ) : items.length === 0 ? (
        <EmptyState title="All caught up" description="No workspace notifications have been recorded yet." />
      ) : (
        <div className="border border-line rounded-lg bg-surface divide-y divide-line">
          {items.map((n) => (
            <div
              key={n.id}
              className={`px-5 py-4 flex items-start justify-between gap-4 ${
                n.isRead ? 'opacity-70' : ''
              }`}
            >
              <div className="min-w-0">
                <p className="text-[14px] font-medium text-ink">{n.title}</p>
                <p className="text-[13px] text-ink-secondary mt-0.5">{n.message}</p>
                <p className="text-[11.5px] font-mono text-ink-secondary mt-1">
                  {humanizeLabel(n.type)} · {formatDateTime(n.createdAt, dateFormat, timezone)}
                </p>
              </div>
              {!n.isRead && (
                <button
                  onClick={() => markRead(n.id)}
                  className={`${btnSecondary} py-1 px-2.5 min-h-[30px] text-[12px]`}
                >
                  Mark read
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function TeamView() {
  const { user, shop, toast } = useAuth();
  const defaultCountry = shop?.countryCode || DEFAULT_COUNTRY_CODE;
  const dateFormat = shop?.dateFormat || DEFAULT_DATE_FORMAT;
  const timezone = shop?.timezone || DEFAULT_TIMEZONE;
  const [members, setMembers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [accessDenied, setAccessDenied] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phoneCountryCode, setPhoneCountryCode] = useState(defaultCountry);
  const [phoneNationalNumber, setPhoneNationalNumber] = useState('');
  const [phoneValid, setPhoneValid] = useState(true);
  const [role, setRole] = useState<UserRole>('sales');
  const [password, setPassword] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      setError('');
      setAccessDenied(false);
      const res = await apiRequest<User[]>('/users');
      setMembers(res);
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        setAccessDenied(true);
      } else {
        setError(err instanceof Error ? err.message : 'Unable to load team.');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (phoneNationalNumber.trim() && !phoneValid) {
      toast('error', 'Invalid phone number', 'Please enter a valid mobile number for the selected country.');
      return;
    }
    setSaving(true);
    try {
      const cc = resolveCountry(phoneCountryCode);
      await apiRequest('/users', {
        method: 'POST',
        body: {
          name: name.trim(),
          email: email.trim(),
          role,
          password,
          ...(phoneNationalNumber.trim()
            ? {
                phone: `${cc.callingCode}${phoneNationalNumber.replace(/\D/g, '')}`,
                phoneCountryCode,
                phoneNationalNumber: phoneNationalNumber.trim(),
              }
            : {}),
        },
      });
      toast('success', 'Staff account created', `${name.trim()} added as ${role}.`);
      setCreateOpen(false);
      setName('');
      setEmail('');
      setPhoneCountryCode(defaultCountry);
      setPhoneNationalNumber('');
      setPhoneValid(true);
      setPassword('');
      await load();
    } catch (err) {
      toast('error', 'Failed to create staff', err instanceof Error ? err.message : 'Error.');
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (member: User) => {
    try {
      await apiRequest(`/users/${member.id}`, {
        method: 'PATCH',
        body: { isActive: !member.isActive },
      });
      toast('info', member.isActive ? 'Account deactivated' : 'Account reactivated', member.name);
      await load();
    } catch (err) {
      toast('error', 'Update rejected', err instanceof Error ? err.message : 'Error.');
    }
  };

  if (accessDenied) {
    return (
      <AccessDeniedState
        title="Access denied"
        description="Only shop owners can view and manage team accounts and role assignments."
      />
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Team"
        subtitle="Manage store accounts and assign owner, sales, or dispatch permissions."
        actions={
          <button onClick={() => setCreateOpen((v) => !v)} className={btnPrimary}>
            <Plus className="w-4 h-4" />
            Add team member
          </button>
        }
      />

      {createOpen && (
        <form onSubmit={handleCreate} className="border border-accent/30 rounded-lg bg-surface p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-[15px] font-semibold text-ink">Add team member</h2>
              <p className="text-[12.5px] text-ink-secondary">
                Create a shop-scoped account with assigned role permissions.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="text-[12.5px] text-ink-secondary hover:text-ink cursor-pointer"
            >
              Cancel
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className={labelClass}>Full name</label>
              <input required value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
            </div>
            <div>
              <label className={labelClass}>Work email</label>
              <input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} className={inputClass} />
            </div>
            <PhoneInput
              label="Phone"
              countryCode={phoneCountryCode}
              nationalNumber={phoneNationalNumber}
              onChange={(val) => {
                setPhoneCountryCode(val.countryCode);
                setPhoneNationalNumber(val.nationalNumber);
                setPhoneValid(val.valid);
              }}
            />
            <div>
              <label className={labelClass}>Role</label>
              <select value={role} onChange={(e) => setRole(e.target.value as UserRole)} className={inputClass}>
                <option value="sales">Sales Staff</option>
                <option value="dispatch">Dispatch Staff</option>
                <option value="owner">Shop Owner</option>
              </select>
            </div>
            <div className="md:col-span-2">
              <label className={labelClass}>Temporary password (min 8 chars)</label>
              <input required minLength={8} type="password" value={password} onChange={(e) => setPassword(e.target.value)} className={inputClass} />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-line">
            <button type="button" onClick={() => setCreateOpen(false)} className={btnSecondary}>
              Cancel
            </button>
            <button type="submit" disabled={saving} className={btnPrimary}>
              {saving ? 'Creating...' : 'Create account'}
            </button>
          </div>
        </form>
      )}

      {error && <ErrorBanner message={error} onRetry={load} />}

      {loading ? (
        <TableSkeleton rows={5} />
      ) : (
        <div className="border border-line rounded-lg bg-surface">
          <div className="hidden lg:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-line text-[12px] text-ink-secondary font-medium">
                  <th className="py-3 px-4">Member</th>
                  <th className="py-3 px-3">Role</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-3">Last sign-in</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line text-[13.5px]">
                {members.map((m) => (
                  <tr key={m.id}>
                    <td className="py-3 px-4">
                      <p className="font-medium text-ink">{m.name}</p>
                      <p className="text-[12px] text-ink-secondary">{m.email}</p>
                      {m.phone && <p className="text-[11.5px] font-mono text-ink-secondary">{m.phone}</p>}
                    </td>
                    <td className="py-3 px-3 text-ink">{humanizeLabel(m.role)}</td>
                    <td
                      className={`py-3 px-3 font-medium ${
                        m.isActive ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'
                      }`}
                    >
                      {m.isActive ? 'Active' : 'Inactive'}
                    </td>
                    <td className="py-3 px-3 text-[12.5px] text-ink-secondary whitespace-nowrap">
                      {formatDateTime(m.lastLoginAt, dateFormat, timezone)}
                    </td>
                    <td className="py-3 px-4 text-right">
                      {m.id !== user?.id ? (
                        <button
                          onClick={() => toggleActive(m)}
                          className={`${btnSecondary} py-1 px-2.5 min-h-[30px] text-[12px]`}
                        >
                          {m.isActive ? 'Deactivate' : 'Reactivate'}
                        </button>
                      ) : (
                        <span className="text-[12px] text-ink-secondary">Current session</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="lg:hidden divide-y divide-line">
            {members.map((m) => (
              <div key={m.id} className="px-4 py-3 space-y-1">
                <div className="flex items-center justify-between gap-3">
                  <p className="font-medium text-[13.5px] text-ink truncate">{m.name}</p>
                  <span
                    className={`text-[12px] font-medium shrink-0 ${
                      m.isActive ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'
                    }`}
                  >
                    {m.isActive ? 'Active' : 'Inactive'}
                  </span>
                </div>
                <p className="text-[12px] text-ink-secondary truncate">
                  {m.email} · {humanizeLabel(m.role)}
                </p>
                <div className="flex items-center justify-between gap-3 pt-1">
                  <span className="text-[11.5px] text-ink-secondary font-mono">
                    {formatDateTime(m.lastLoginAt, dateFormat, timezone)}
                  </span>
                  {m.id !== user?.id ? (
                    <button
                      onClick={() => toggleActive(m)}
                      className={`${btnSecondary} py-1 px-2.5 min-h-[30px] text-[12px]`}
                    >
                      {m.isActive ? 'Deactivate' : 'Reactivate'}
                    </button>
                  ) : (
                    <span className="text-[12px] text-ink-secondary">Current session</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

    </div>
  );
}

export function AuditLogsView() {
  const { shop } = useAuth();
  const dateFormat = shop?.dateFormat || DEFAULT_DATE_FORMAT;
  const timezone = shop?.timezone || DEFAULT_TIMEZONE;
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      setError('');
      const res = await apiRequest<AuditLog[]>(`/audit-logs?search=${encodeURIComponent(search)}&limit=120`);
      setLogs(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load audit logs.');
    } finally {
      setLoading(false);
    }
  }, [search]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Audit Logs"
        subtitle="Immutable record of authentication events, order mutations, stock changes, and approvals."
      />
      <div className="relative max-w-md">
        <Search className="w-4 h-4 text-ink-secondary absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search action, actor, or summary..."
          className={`${inputClass} pl-9`}
        />
      </div>
      {error && <ErrorBanner message={error} onRetry={load} />}
      {loading ? (
        <TableSkeleton rows={6} />
      ) : (
        <div className="border border-line rounded-lg bg-surface overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-line text-[12px] text-ink-secondary font-medium">
                <th className="py-3 px-4">Timestamp</th>
                <th className="py-3 px-3">Action</th>
                <th className="py-3 px-3">Actor</th>
                <th className="py-3 px-4">Summary</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line text-[13px]">
              {logs.map((l) => (
                <tr key={l.id}>
                  <td className="py-2.5 px-4 font-mono text-[12px] text-ink-secondary whitespace-nowrap">
                    {formatDateTime(l.createdAt, dateFormat, timezone)}
                  </td>
                  <td className="py-2.5 px-3 font-mono text-[12px] text-ink whitespace-nowrap">
                    {l.action}
                  </td>
                  <td className="py-2.5 px-3 text-ink-secondary whitespace-nowrap">
                    {l.actorName} · {l.actorRole}
                  </td>
                  <td className="py-2.5 px-4 text-ink">{l.summary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function AccessDeniedState({
  title,
  description,
  onReturn,
}: {
  title: string;
  description: string;
  onReturn?: () => void;
}) {
  return (
    <div className="max-w-lg mx-auto py-14 sm:py-20">
      <div className="border border-line rounded-lg bg-surface p-6 sm:p-8 text-center space-y-4">
        <div className="w-11 h-11 rounded-full bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-400 flex items-center justify-center mx-auto">
          <ShieldAlert className="w-5 h-5" />
        </div>
        <div className="space-y-1.5">
          <h1 className="text-[20px] font-semibold text-ink">{title}</h1>
          <p className="text-[13.5px] text-ink-secondary leading-relaxed">{description}</p>
        </div>
        {onReturn && (
          <div className="pt-2">
            <button type="button" onClick={onReturn} className={btnPrimary}>
              Return to Overview
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

interface AdminOverviewResponse {
  shop: { id: string; name: string; code: string; currency: string };
  scopeLabel: string;
  environment: 'development' | 'production';
  seedResetAllowed: boolean;
  staffSummary: {
    total: number;
    active: number;
    owners: number;
    sales: number;
    dispatch: number;
  };
  report: VerificationReport;
  recentAudit: AuditLog[];
}

export function AdminView({ onNavigate }: { onNavigate: (key: NavKey) => void }) {
  const { shop, refreshProfile, triggerSync, toast } = useAuth();
  const dateFormat = shop?.dateFormat || DEFAULT_DATE_FORMAT;
  const timezone = shop?.timezone || DEFAULT_TIMEZONE;
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [accessDenied, setAccessDenied] = useState(false);
  const [error, setError] = useState('');
  const [verifying, setVerifying] = useState(false);

  const [resetOpen, setResetOpen] = useState(false);
  const [resetConfirmText, setResetConfirmText] = useState('');
  const [resetPassword, setResetPassword] = useState('');
  const [resetError, setResetError] = useState('');
  const [resetting, setResetting] = useState(false);

  const load = useCallback(async () => {
    setError('');
    setAccessDenied(false);
    try {
      const data = await apiRequest<AdminOverviewResponse>('/admin/overview');
      setOverview(data);
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        setAccessDenied(true);
      } else {
        setError(err instanceof Error ? err.message : 'Unable to load administration workspace.');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const runVerify = async () => {
    setVerifying(true);
    try {
      const report = await apiRequest<VerificationReport>('/admin/verify?scope=all');
      setOverview((prev) => (prev ? { ...prev, report } : prev));
      toast('success', 'Verification complete', report.ok ? 'All integrity checks passed.' : 'Review flagged items.');
    } catch (err) {
      toast('error', 'Verification failed', err instanceof Error ? err.message : 'Error.');
    } finally {
      setVerifying(false);
    }
  };

  const handleSeedReset = async (e: FormEvent) => {
    e.preventDefault();
    setResetError('');
    if (resetConfirmText.trim() !== 'RESET_DEV_DATA') {
      setResetError('Type RESET_DEV_DATA exactly to confirm.');
      return;
    }
    if (!resetPassword) {
      setResetError('Enter your current owner password to verify this action.');
      return;
    }
    setResetting(true);
    try {
      const res = await apiRequest<{ report: VerificationReport }>('/admin/seed-reset', {
        method: 'POST',
        body: { confirm: 'RESET_DEV_DATA', password: resetPassword },
      });
      setOverview((prev) => (prev ? { ...prev, report: res.report } : prev));
      setResetOpen(false);
      setResetConfirmText('');
      setResetPassword('');
      await refreshProfile();
      triggerSync();
      toast('success', 'Development data reset', 'Sample store data regenerated and verified.');
    } catch (err) {
      setResetError(err instanceof Error ? err.message : 'Unable to reset development data.');
    } finally {
      setResetting(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-5">
        <PageHeader title="Admin" subtitle="Shop owner administration and data controls." />
        <TableSkeleton rows={6} />
      </div>
    );
  }

  if (accessDenied) {
    return (
      <AccessDeniedState
        title="403 · Access denied"
        description="Your account does not have Shop Owner permissions to open the administration console. Contact a store owner if you need access."
        onReturn={() => onNavigate('overview')}
      />
    );
  }

  if (error || !overview) {
    return (
      <div className="space-y-5">
        <PageHeader title="Admin" subtitle="Shop owner administration and data controls." />
        <ErrorBanner message={error || 'Unable to load admin overview.'} onRetry={load} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Admin"
        subtitle={`${overview.scopeLabel} for ${overview.shop.name}. Changes here apply only to your store workspace.`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => onNavigate('api-docs')} className={btnSecondary}>
              <Code2 className="w-4 h-4" />
              API Reference
            </button>
            <button type="button" onClick={runVerify} disabled={verifying} className={btnSecondary}>
              <RefreshCw className={`w-4 h-4 ${verifying ? 'animate-spin' : ''}`} />
              {verifying ? 'Checking...' : 'Run checks'}
            </button>
          </div>
        }
      />

      {/* Staff & workspace summary */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border border-line rounded-lg bg-surface divide-y sm:divide-y-0 sm:gap-px sm:bg-line overflow-hidden">
        <div className="p-4 bg-surface">
          <p className="text-[12px] text-ink-secondary">Active team members</p>
          <p className="mt-1 text-[20px] font-mono font-semibold tabular-nums text-ink">
            {overview.staffSummary.active} / {overview.staffSummary.total}
          </p>
          <p className="mt-1 text-[11.5px] text-ink-secondary">
            {overview.staffSummary.owners} owner · {overview.staffSummary.sales} sales · {overview.staffSummary.dispatch} dispatch
          </p>
        </div>
        <div className="p-4 bg-surface">
          <p className="text-[12px] text-ink-secondary">Store code</p>
          <p className="mt-1 text-[20px] font-mono font-semibold text-ink">{overview.shop.code}</p>
        </div>
        <div className="p-4 bg-surface">
          <p className="text-[12px] text-ink-secondary">Data integrity</p>
          <p
            className={`mt-1 text-[20px] font-semibold ${
              overview.report.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'
            }`}
          >
            {overview.report.ok ? 'Verified' : 'Issues found'}
          </p>
          <p className="mt-1 text-[11.5px] text-ink-secondary font-mono tabular-nums">
            {overview.report.checks.filter((c) => c.passed).length} / {overview.report.checks.length} checks passed
          </p>
        </div>
        <div className="p-4 bg-surface">
          <p className="text-[12px] text-ink-secondary">Environment</p>
          <p className="mt-1 text-[20px] font-semibold text-ink capitalize">{overview.environment}</p>
          <p className="mt-1 text-[11.5px] text-ink-secondary">
            {overview.seedResetAllowed ? 'Dev reset available' : 'Production protected'}
          </p>
        </div>
      </section>

      {/* Data Integrity Checks */}
      <section className="border border-line rounded-lg bg-surface p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-[16px] font-semibold text-ink flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-accent" />
              Database integrity
            </h2>
            <p className="text-[13px] text-ink-secondary mt-0.5">
              Stock reconciliation, order totals, and record relationship checks.
            </p>
          </div>
          {overview.seedResetAllowed && (
            <button
              type="button"
              onClick={() => {
                setResetConfirmText('');
                setResetPassword('');
                setResetError('');
                setResetOpen(true);
              }}
              className={btnDanger}
            >
              Reset development data
            </button>
          )}
        </div>

        <div className="border border-line rounded-lg">
          <div className="hidden lg:block overflow-x-auto">
            <table className="w-full text-left border-collapse text-[12.5px]">
              <thead>
                <tr className="border-b border-line text-ink-secondary font-medium">
                  <th className="py-2.5 px-3">Check</th>
                  <th className="py-2.5 px-3 text-right">Records</th>
                  <th className="py-2.5 px-3 text-right">Issues</th>
                  <th className="py-2.5 px-3 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {overview.report.checks.map((chk) => (
                  <tr key={chk.name}>
                    <td className="py-2 px-3">
                      <p className="text-ink font-medium">{chk.name}</p>
                      {chk.details && (
                        <p className="text-[11.5px] text-red-700 dark:text-red-400 mt-0.5">{chk.details}</p>
                      )}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-ink-secondary">{chk.checkedCount}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-ink-secondary">{chk.issueCount}</td>
                    <td
                      className={`py-2 px-3 text-right font-mono font-semibold whitespace-nowrap ${
                        chk.passed ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'
                      }`}
                    >
                      {chk.passed ? 'Pass' : 'Fail'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="lg:hidden divide-y divide-line">
            {overview.report.checks.map((chk) => (
              <div key={chk.name} className="px-3.5 py-2.5 space-y-1">
                <div className="flex items-start justify-between gap-3">
                  <p className="text-ink font-medium text-[12.5px]">{chk.name}</p>
                  <span
                    className={`font-mono font-semibold text-[12px] shrink-0 ${
                      chk.passed ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'
                    }`}
                  >
                    {chk.passed ? 'Pass' : 'Fail'}
                  </span>
                </div>
                <p className="font-mono text-[11.5px] tabular-nums text-ink-secondary">
                  {chk.checkedCount} records · {chk.issueCount} issues
                </p>
                {chk.details && <p className="text-[11.5px] text-red-700 dark:text-red-400">{chk.details}</p>}
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Recent Audit Activity */}
      <section className="border border-line rounded-lg bg-surface overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-line">
          <h2 className="text-[15px] font-semibold text-ink">Recent activity log</h2>
          <button
            type="button"
            onClick={() => onNavigate('team')}
            className="text-[12.5px] font-medium text-accent hover:text-accent-hover cursor-pointer"
          >
            Manage team
          </button>
        </div>
        <div className="hidden lg:block overflow-x-auto">
          <table className="w-full text-left border-collapse text-[13px]">
            <thead>
              <tr className="border-b border-line text-[12px] text-ink-secondary font-medium">
                <th className="py-2.5 px-4">Time</th>
                <th className="py-2.5 px-3">Actor</th>
                <th className="py-2.5 px-3">Action</th>
                <th className="py-2.5 px-4">Summary</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {overview.recentAudit.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-6 px-4 text-center text-ink-secondary">
                    No activity recorded yet.
                  </td>
                </tr>
              ) : (
                overview.recentAudit.map((l) => (
                  <tr key={l.id}>
                    <td className="py-2.5 px-4 font-mono text-[12px] text-ink-secondary whitespace-nowrap">
                      {formatDateTime(l.createdAt, dateFormat, timezone)}
                    </td>
                    <td className="py-2.5 px-3 text-ink-secondary whitespace-nowrap">
                      {l.actorName} · {humanizeLabel(l.actorRole)}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[12px] text-ink whitespace-nowrap">
                      {humanizeLabel(l.action.toLowerCase())}
                    </td>
                    <td className="py-2.5 px-4 text-ink">{l.summary}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <div className="lg:hidden divide-y divide-line">
          {overview.recentAudit.length === 0 ? (
            <p className="py-6 px-4 text-center text-[13px] text-ink-secondary">No activity recorded yet.</p>
          ) : (
            overview.recentAudit.map((l) => (
              <div key={l.id} className="px-4 py-2.5 space-y-0.5">
                <div className="flex items-center justify-between gap-3">
                  <p className="font-mono text-[12px] text-ink truncate">{humanizeLabel(l.action.toLowerCase())}</p>
                  <span className="font-mono text-[11px] text-ink-secondary shrink-0">
                    {formatDateTime(l.createdAt, dateFormat, timezone)}
                  </span>
                </div>
                <p className="text-[12px] text-ink-secondary">
                  {l.actorName} · {humanizeLabel(l.actorRole)}
                </p>
                <p className="text-[12px] text-ink">{l.summary}</p>
              </div>
            ))
          )}
        </div>
      </section>

      <Modal
        open={resetOpen}
        title="Reset development data"
        subtitle="Replaces sample records with a clean development dataset. Requires owner password confirmation."
        onClose={() => setResetOpen(false)}
        footer={
          <>
            <button type="button" onClick={() => setResetOpen(false)} className={btnSecondary}>
              Cancel
            </button>
            <button
              type="submit"
              form="admin-seed-reset-form"
              disabled={resetting || resetConfirmText.trim() !== 'RESET_DEV_DATA' || !resetPassword}
              className={btnDanger}
            >
              {resetting ? 'Resetting...' : 'Reset data'}
            </button>
          </>
        }
      >
        <form id="admin-seed-reset-form" onSubmit={handleSeedReset} className="space-y-4">
          {resetError && (
            <div className="px-3.5 py-2.5 text-[13px] text-red-800 dark:text-red-300 bg-red-50/70 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 rounded-md">
              {resetError}
            </div>
          )}
          <p className="text-[13px] text-ink-secondary leading-relaxed">
            Type <span className="font-mono font-semibold text-ink">RESET_DEV_DATA</span> and confirm your current password to continue. This action is disabled in production.
          </p>
          <div>
            <label className={labelClass} htmlFor="reset-phrase">Confirmation phrase</label>
            <input
              id="reset-phrase"
              required
              value={resetConfirmText}
              onChange={(e) => setResetConfirmText(e.target.value)}
              placeholder="RESET_DEV_DATA"
              className={`${inputClass} font-mono`}
            />
          </div>
          <div>
            <label className={labelClass} htmlFor="reset-password">Current owner password</label>
            <input
              id="reset-password"
              required
              type="password"
              autoComplete="current-password"
              value={resetPassword}
              onChange={(e) => setResetPassword(e.target.value)}
              placeholder="Enter your password"
              className={inputClass}
            />
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function SettingsView({ onNavigate }: { onNavigate?: (key: NavKey) => void }) {
  const { user, shop, refreshProfile, toast } = useAuth();
  const isOwner = user?.role === 'owner';

  const [shopName, setShopName] = useState(shop?.name || '');
  const [countryCode, setCountryCode] = useState(shop?.countryCode || DEFAULT_COUNTRY_CODE);
  const [currency, setCurrency] = useState(shop?.currency || 'INR');
  const [currencyManualOverride, setCurrencyManualOverride] = useState(Boolean(shop?.currencyManualOverride));
  const [locale, setLocale] = useState(shop?.locale || DEFAULT_LOCALE);
  const [dateFormat, setDateFormat] = useState<'DD/MM/YYYY' | 'MM/DD/YYYY' | 'YYYY-MM-DD'>(
    shop?.dateFormat || DEFAULT_DATE_FORMAT
  );
  const [timezone, setTimezone] = useState(shop?.timezone || DEFAULT_TIMEZONE);
  const [shopPhoneCC, setShopPhoneCC] = useState(shop?.phoneCountryCode || shop?.countryCode || DEFAULT_COUNTRY_CODE);
  const [shopPhoneNat, setShopPhoneNat] = useState(shop?.phoneNationalNumber || '');
  const [shopPhoneValid, setShopPhoneValid] = useState(true);
  const [addr, setAddr] = useState<AddressDraft>({
    line1: shop?.address || '',
    city: shop?.city || '',
    district: shop?.district || '',
    state: shop?.state || '',
    postalCode: shop?.postalCode || '',
    country: shop?.countryName || resolveCountry(shop?.countryCode || DEFAULT_COUNTRY_CODE).name,
    countryCode: shop?.countryCode || DEFAULT_COUNTRY_CODE,
  });

  const [gstRegistered, setGstRegistered] = useState(Boolean(shop?.gstRegistered));
  const [gstEnabled, setGstEnabled] = useState(Boolean(shop?.gstEnabled));
  const [gstin, setGstin] = useState(shop?.gstin || '');
  const [invoicePrefix, setInvoicePrefix] = useState(shop?.invoicePrefix || 'INV/');
  const [taxRate, setTaxRate] = useState(String(shop?.taxRatePercent ?? 18));
  const [maxSalesDisc, setMaxSalesDisc] = useState(String(shop?.maxSalesDiscountPercent ?? 10));
  const [expiryHours, setExpiryHours] = useState(String(shop?.reservationExpiryHours ?? 24));
  const [savingShop, setSavingShop] = useState(false);

  const [profileName, setProfileName] = useState(user?.name || '');
  const [profilePhoneCC, setProfilePhoneCC] = useState(user?.phoneCountryCode || shop?.countryCode || DEFAULT_COUNTRY_CODE);
  const [profilePhoneNat, setProfilePhoneNat] = useState(user?.phoneNationalNumber || '');
  const [profilePhoneValid, setProfilePhoneValid] = useState(true);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [savingPw, setSavingPw] = useState(false);

  useEffect(() => {
    if (!shop) return;
    const cc = shop.countryCode || DEFAULT_COUNTRY_CODE;
    const cfg = resolveCountry(cc);
    setShopName(shop.name || '');
    setCountryCode(cc);
    setCurrency(shop.currency || cfg.currencyCode);
    setCurrencyManualOverride(Boolean(shop.currencyManualOverride));
    setLocale(shop.locale || cfg.defaultLocale);
    setDateFormat(shop.dateFormat || cfg.defaultDateFormat);
    setTimezone(shop.timezone || cfg.defaultTimezone);
    setShopPhoneCC(shop.phoneCountryCode || cc);
    setShopPhoneNat(shop.phoneNationalNumber || '');
    setShopPhoneValid(true);
    setAddr({
      line1: shop.address || '',
      city: shop.city || '',
      district: shop.district || '',
      state: shop.state || '',
      postalCode: shop.postalCode || '',
      country: shop.countryName || cfg.name,
      countryCode: cc,
    });
    setGstRegistered(Boolean(shop.gstRegistered));
    setGstEnabled(Boolean(shop.gstEnabled));
    setGstin(shop.gstin || '');
    setInvoicePrefix(shop.invoicePrefix || 'INV/');
    setTaxRate(String(shop.taxRatePercent ?? 18));
    setMaxSalesDisc(String(shop.maxSalesDiscountPercent ?? 10));
    setExpiryHours(String(shop.reservationExpiryHours ?? 24));
  }, [shop]);

  useEffect(() => {
    if (!user) return;
    setProfileName(user.name || '');
    setProfilePhoneCC(user.phoneCountryCode || shop?.countryCode || DEFAULT_COUNTRY_CODE);
    setProfilePhoneNat(user.phoneNationalNumber || '');
    setProfilePhoneValid(true);
  }, [user, shop?.countryCode]);

  const isIndia = countryCode === 'IN';
  const currentCountry = resolveCountry(countryCode);

  const handleCountryChange = (next: ReturnType<typeof resolveCountry>) => {
    setCountryCode(next.iso2);
    setLocale(next.defaultLocale);
    setDateFormat(next.defaultDateFormat);
    setTimezone(next.defaultTimezone);
    setShopPhoneCC(next.iso2);
    setAddr((prev) => ({
      ...prev,
      countryCode: next.iso2,
      country: next.name,
      state: next.iso2 === countryCode ? prev.state : '',
      district: next.iso2 === 'IN' ? prev.district : undefined,
    }));
    if (!currencyManualOverride) {
      setCurrency(next.currencyCode);
    }
    if (next.iso2 !== 'IN') {
      setGstEnabled(false);
    }
  };

  const saveShop = async (e: FormEvent) => {
    e.preventDefault();
    if (shopPhoneNat.trim() && !shopPhoneValid) {
      toast('error', 'Invalid store phone', 'Please enter a valid phone number for the selected country.');
      return;
    }
    if (isIndia && addr.postalCode.trim() && !validateIndianPinCode(addr.postalCode)) {
      toast('error', 'Invalid PIN code', 'Enter a valid 6-digit Indian PIN code.');
      return;
    }
    if (isIndia && gstin.trim() && !validateGstin(gstin)) {
      toast('error', 'Invalid GSTIN', 'Enter a valid 15-character GSTIN or leave it blank.');
      return;
    }
    setSavingShop(true);
    try {
      await apiRequest('/shops/current', {
        method: 'PATCH',
        body: {
          name: shopName.trim(),
          countryCode,
          countryName: currentCountry.name,
          callingCode: currentCountry.callingCode,
          currency,
          currencyManualOverride,
          locale,
          dateFormat,
          timezone,
          address: addr.line1.trim(),
          city: addr.city.trim(),
          district: isIndia ? addr.district?.trim() || '' : '',
          state: addr.state.trim(),
          postalCode: addr.postalCode.trim(),
          phoneCountryCode: shopPhoneCC,
          phoneNationalNumber: shopPhoneNat.trim(),
          gstEnabled: isIndia ? gstEnabled : false,
          gstRegistered: isIndia ? gstRegistered : false,
          gstin: isIndia ? gstin.trim().toUpperCase() : '',
          invoicePrefix: invoicePrefix.trim() || 'INV/',
          taxRatePercent: Number(taxRate),
          maxSalesDiscountPercent: Number(maxSalesDisc),
          reservationExpiryHours: Number(expiryHours),
        },
      });
      await refreshProfile();
      toast('success', 'Store settings saved', 'Localization, tax, and order rules updated.');
    } catch (err) {
      toast('error', 'Save failed', err instanceof Error ? err.message : 'Error.');
    } finally {
      setSavingShop(false);
    }
  };

  const saveProfile = async (e: FormEvent) => {
    e.preventDefault();
    if (profilePhoneNat.trim() && !profilePhoneValid) {
      toast('error', 'Invalid phone number', 'Enter a valid mobile number for the selected country.');
      return;
    }
    try {
      await apiRequest('/users/me', {
        method: 'PATCH',
        body: {
          name: profileName.trim(),
          phoneCountryCode: profilePhoneCC,
          phoneNationalNumber: profilePhoneNat.trim(),
        },
      });
      await refreshProfile();
      toast('success', 'Profile updated');
    } catch (err) {
      toast('error', 'Update failed', err instanceof Error ? err.message : 'Error.');
    }
  };

  const changePassword = async (e: FormEvent) => {
    e.preventDefault();
    setSavingPw(true);
    try {
      await apiRequest('/auth/change-password', {
        method: 'POST',
        body: { currentPassword, newPassword },
      });
      setCurrentPassword('');
      setNewPassword('');
      toast('success', 'Password changed', 'Existing sessions on other devices were signed out.');
    } catch (err) {
      toast('error', 'Password update failed', err instanceof Error ? err.message : 'Error.');
    } finally {
      setSavingPw(false);
    }
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <PageHeader
        title="Settings"
        subtitle="Manage store localization, tax rules, your profile, and account security."
        actions={
          isOwner && onNavigate ? (
            <button type="button" onClick={() => onNavigate('admin')} className={btnSecondary}>
              <ShieldCheck className="w-4 h-4" />
              Open Admin
            </button>
          ) : undefined
        }
      />

      {isOwner && (
        <form onSubmit={saveShop} className="border border-line rounded-lg bg-surface p-5 sm:p-6 space-y-6">
          <div className="space-y-4">
            <div>
              <h2 className="text-[16px] font-semibold text-ink">Store configuration &amp; localization</h2>
              <p className="text-[12.5px] text-ink-secondary mt-0.5">
                Existing orders, returns, and refunds keep their saved amounts when you change these settings.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label className={labelClass}>Store name</label>
                <input value={shopName} onChange={(e) => setShopName(e.target.value)} className={inputClass} />
              </div>
              <CountrySelect
                label="Country / region"
                value={countryCode}
                onChange={handleCountryChange}
              />
              <div className="sm:col-span-2">
                <PhoneInput
                  label="Store phone"
                  countryCode={shopPhoneCC}
                  nationalNumber={shopPhoneNat}
                  onChange={(val) => {
                    setShopPhoneCC(val.countryCode);
                    setShopPhoneNat(val.nationalNumber);
                    setShopPhoneValid(val.valid);
                  }}
                />
              </div>
              <div>
                <label className={labelClass}>Date format</label>
                <select
                  value={dateFormat}
                  onChange={(e) => setDateFormat(e.target.value as 'DD/MM/YYYY' | 'MM/DD/YYYY' | 'YYYY-MM-DD')}
                  className={inputClass}
                >
                  <option value="DD/MM/YYYY">DD/MM/YYYY (India, UK, EU)</option>
                  <option value="MM/DD/YYYY">MM/DD/YYYY (US)</option>
                  <option value="YYYY-MM-DD">YYYY-MM-DD (ISO)</option>
                </select>
              </div>
              <div>
                <label className={labelClass}>Timezone &amp; locale</label>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    placeholder="Asia/Kolkata"
                    className={`${inputClass} font-mono text-[12.5px]`}
                    aria-label="Timezone"
                  />
                  <input
                    value={locale}
                    onChange={(e) => setLocale(e.target.value)}
                    placeholder="en-IN"
                    className={`${inputClass} font-mono text-[12.5px]`}
                    aria-label="Locale"
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-line space-y-3">
            <h3 className="text-[14px] font-semibold text-ink">Store / warehouse address</h3>
            <SmartAddressForm
              value={addr}
              onChange={(next) => setAddr(next)}
              showCountry={false}
              showRegion={false}
              compact
            />
          </div>

          <div className="pt-4 border-t border-line space-y-4">
            <h3 className="text-[14px] font-semibold text-ink">
              {isIndia ? 'Tax & Indian GST settings' : 'Tax & order rules'}
            </h3>
            {isIndia && (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-5">
                  <label className="flex items-center gap-2 text-[13px] text-ink cursor-pointer">
                    <input
                      type="checkbox"
                      checked={gstRegistered}
                      onChange={(e) => setGstRegistered(e.target.checked)}
                      className="w-4 h-4 accent-indigo-700"
                    />
                    GST registered business
                  </label>
                  <label className="flex items-center gap-2 text-[13px] text-ink cursor-pointer">
                    <input
                      type="checkbox"
                      checked={gstEnabled}
                      onChange={(e) => setGstEnabled(e.target.checked)}
                      className="w-4 h-4 accent-indigo-700"
                    />
                    Apply CGST / SGST / IGST breakdown on orders
                  </label>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className={labelClass}>GSTIN (optional)</label>
                    <input
                      value={gstin}
                      maxLength={15}
                      onChange={(e) => setGstin(e.target.value.toUpperCase().replace(/[^0-9A-Z]/g, ''))}
                      placeholder="27AABCI1234F1Z5"
                      className={`${inputClass} font-mono uppercase`}
                    />
                    {gstin.length > 0 && !validateGstin(gstin) && (
                      <p className="mt-1 text-[11.5px] text-amber-700 dark:text-amber-400">
                        Expected 15-character GSTIN format.
                      </p>
                    )}
                  </div>
                  <div>
                    <label className={labelClass}>Invoice prefix</label>
                    <input
                      value={invoicePrefix}
                      onChange={(e) => setInvoicePrefix(e.target.value)}
                      placeholder="IRH/24-25/"
                      className={`${inputClass} font-mono`}
                    />
                  </div>
                </div>
                <p className="text-[11.5px] text-ink-secondary">
                  Tax calculations are configurable operational estimates for order summaries and do not replace formal tax filing advice.
                </p>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className={labelClass}>{isIndia && gstEnabled ? 'Default GST rate (%)' : 'Tax rate (%)'}</label>
                <div className="flex gap-2">
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    max="50"
                    value={taxRate}
                    onChange={(e) => setTaxRate(e.target.value)}
                    className={`${inputClass} font-mono`}
                  />
                </div>
                {isIndia && (
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {DEFAULT_GST_RATES.map((rate) => (
                      <button
                        key={rate}
                        type="button"
                        onClick={() => setTaxRate(String(rate))}
                        className={`px-2 py-0.5 text-[11px] font-mono border rounded cursor-pointer transition-colors ${
                          Number(taxRate) === rate
                            ? 'border-accent bg-accent/10 text-accent'
                            : 'border-line text-ink-secondary hover:text-ink'
                        }`}
                      >
                        {rate}%
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div>
                <label className={labelClass}>Sales staff max discount (%)</label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  max="50"
                  value={maxSalesDisc}
                  onChange={(e) => setMaxSalesDisc(e.target.value)}
                  className={`${inputClass} font-mono`}
                />
              </div>
              <div>
                <label className={labelClass}>Reservation expiry (hours)</label>
                <input
                  type="number"
                  min="1"
                  max="720"
                  value={expiryHours}
                  onChange={(e) => setExpiryHours(e.target.value)}
                  className={`${inputClass} font-mono`}
                />
              </div>
            </div>
          </div>

          <div className="pt-2 border-t border-line flex justify-end">
            <button type="submit" disabled={savingShop} className={btnPrimary}>
              {savingShop ? 'Saving...' : 'Save store settings'}
            </button>
          </div>
        </form>
      )}

      <form onSubmit={saveProfile} className="border border-line rounded-lg bg-surface p-5 sm:p-6 space-y-4">
        <h2 className="text-[16px] font-semibold text-ink">Profile</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className={labelClass}>Display name</label>
            <input value={profileName} onChange={(e) => setProfileName(e.target.value)} className={inputClass} />
          </div>
          <div>
            <label className={labelClass}>Email</label>
            <input disabled value={user?.email || ''} className={`${inputClass} opacity-70`} />
          </div>
          <div className="sm:col-span-2">
            <PhoneInput
              label="Mobile number"
              countryCode={profilePhoneCC}
              nationalNumber={profilePhoneNat}
              onChange={(val) => {
                setProfilePhoneCC(val.countryCode);
                setProfilePhoneNat(val.nationalNumber);
                setProfilePhoneValid(val.valid);
              }}
            />
          </div>
        </div>
        <button type="submit" className={btnSecondary}>
          Update profile
        </button>
      </form>

      <form onSubmit={changePassword} className="border border-line rounded-lg bg-surface p-5 sm:p-6 space-y-4">
        <h2 className="text-[16px] font-semibold text-ink">Password and security</h2>
        <p className="text-[13px] text-ink-secondary">
          Updating your password signs out existing sessions across other devices.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className={labelClass}>Current password</label>
            <input required type="password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} className={inputClass} />
          </div>
          <div>
            <label className={labelClass}>New password (min 8 chars)</label>
            <input required minLength={8} type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className={inputClass} />
          </div>
        </div>
        <button type="submit" disabled={savingPw} className={btnSecondary}>
          {savingPw ? 'Updating...' : 'Change password'}
        </button>
      </form>
    </div>
  );
}

export function ApiDocsView() {
  const [spec, setSpec] = useState<{
    info: { title: string; version: string; description: string };
    paths: Record<string, Record<string, { summary: string; tags?: string[] }>>;
  } | null>(null);
  const [filter, setFilter] = useState('');

  useEffect(() => {
    fetch('/api/v1/openapi.json')
      .then((r) => r.json())
      .then((data) => setSpec(data))
      .catch(() => undefined);
  }, []);

  const entries = spec
    ? Object.entries(spec.paths).flatMap(([route, methods]) =>
        Object.entries(methods).map(([method, op]) => ({
          method: method.toUpperCase(),
          route: `/api/v1${route}`,
          summary: op.summary,
          tag: op.tags?.[0] || 'General',
        }))
      )
    : [];

  const filtered = filter.trim()
    ? entries.filter(
        (e) =>
          e.route.toLowerCase().includes(filter.toLowerCase()) ||
          e.summary.toLowerCase().includes(filter.toLowerCase()) ||
          e.tag.toLowerCase().includes(filter.toLowerCase())
      )
    : entries;

  return (
    <div className="space-y-5">
      <PageHeader
        title="REST API Reference"
        subtitle={spec?.info.description || 'OpenAPI 3.0 specification generated directly from the live Express server.'}
        actions={
          <a href="/api/v1/openapi.json" target="_blank" rel="noreferrer" className={btnSecondary}>
            Open JSON spec
          </a>
        }
      />

      <div className="relative max-w-md">
        <Search className="w-4 h-4 text-ink-secondary absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter endpoints or module..."
          className={`${inputClass} pl-9`}
        />
      </div>

      {!spec ? (
        <TableSkeleton rows={6} />
      ) : (
        <div className="border border-line rounded-lg bg-surface">
          <div className="hidden lg:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-line text-[12px] text-ink-secondary font-medium">
                  <th className="py-3 px-4">Method</th>
                  <th className="py-3 px-3">Endpoint</th>
                  <th className="py-3 px-3">Module</th>
                  <th className="py-3 px-4">Summary</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line text-[13px]">
                {filtered.map((e, i) => (
                  <tr key={i}>
                    <td className="py-2.5 px-4 font-mono text-[12px] font-semibold text-accent whitespace-nowrap">
                      {e.method}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[12.5px] text-ink whitespace-nowrap">
                      {e.route}
                    </td>
                    <td className="py-2.5 px-3 text-ink-secondary whitespace-nowrap">{e.tag}</td>
                    <td className="py-2.5 px-4 text-ink-secondary">{e.summary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="lg:hidden divide-y divide-line">
            {filtered.map((e, i) => (
              <div key={i} className="px-4 py-2.5 space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[11.5px] font-semibold text-accent">{e.method}</span>
                  <span className="font-mono text-[12px] text-ink break-all">{e.route}</span>
                </div>
                <p className="text-[11.5px] text-ink-secondary">{e.tag} · {e.summary}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
