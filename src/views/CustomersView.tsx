import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, Pencil, Plus, Search } from 'lucide-react';
import type { CustomerWithStats, Order } from '../../shared/types.ts';
import { DEFAULT_COUNTRY_CODE, resolveCountry } from '../../shared/countries.ts';
import { buildDisplayPhone, splitPhoneInput, validateGstin } from '../../shared/localization.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { apiRequest, formatDate, formatMoney } from '../lib/api.ts';
import {
  CountrySelect,
  PhoneInput,
  SmartAddressForm,
  type AddressDraft,
  type PhoneValue,
} from '../components/LocalizationControls.tsx';
import {
  btnPrimary,
  btnSecondary,
  EmptyState,
  ErrorBanner,
  inputClass,
  labelClass,
  PageHeader,
  StatusText,
  TableSkeleton,
} from '../components/ui.tsx';

function emptyAddress(countryCode: string): AddressDraft {
  const c = resolveCountry(countryCode);
  return {
    label: 'Primary',
    line1: '',
    area: '',
    landmark: '',
    city: '',
    district: '',
    state: '',
    postalCode: '',
    country: c.name,
    countryCode: c.iso2,
  };
}

export function CustomersView({ onOpenOrder }: { onOpenOrder: (id: string) => void }) {
  const { user, shop, syncVersion, toast } = useAuth();
  const canEdit = user?.role === 'owner' || user?.role === 'sales';
  const currency = shop?.currency || 'INR';
  const locale = shop?.locale || 'en-IN';
  const dateFormat = shop?.dateFormat || 'DD/MM/YYYY';
  const timezone = shop?.timezone || 'Asia/Kolkata';
  const defaultCountryCode = shop?.countryCode || DEFAULT_COUNTRY_CODE;

  const [customers, setCustomers] = useState<CustomerWithStats[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [detail, setDetail] = useState<{ customer: CustomerWithStats; orders: Order[] } | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const [name, setName] = useState('');
  const [countryCode, setCountryCode] = useState(defaultCountryCode);
  const [phoneState, setPhoneState] = useState<PhoneValue>({
    countryCode: defaultCountryCode,
    callingCode: resolveCountry(defaultCountryCode).callingCode,
    nationalNumber: '',
    formatted: '',
    valid: false,
  });
  const [email, setEmail] = useState('');
  const [gstin, setGstin] = useState('');
  const [notes, setNotes] = useState('');
  const [address, setAddress] = useState<AddressDraft>(() => emptyAddress(defaultCountryCode));

  const load = useCallback(async () => {
    try {
      setError('');
      const res = await apiRequest<CustomerWithStats[]>(
        `/customers?search=${encodeURIComponent(search.trim())}`
      );
      setCustomers(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load customers.');
    } finally {
      setLoading(false);
    }
  }, [search]);

  useEffect(() => {
    void load();
  }, [load, syncVersion]);

  const openCustomer = async (id: string) => {
    try {
      const res = await apiRequest<{ customer: CustomerWithStats; orders: Order[] }>(`/customers/${id}`);
      setDetail(res);
    } catch (err) {
      toast('error', 'Failed to load customer', err instanceof Error ? err.message : 'Error.');
    }
  };

  const openCreateDrawer = () => {
    const cc = shop?.countryCode || DEFAULT_COUNTRY_CODE;
    const c = resolveCountry(cc);
    setEditingId(null);
    setSubmitted(false);
    setName('');
    setCountryCode(c.iso2);
    setPhoneState({
      countryCode: c.iso2,
      callingCode: c.callingCode,
      nationalNumber: '',
      formatted: '',
      valid: false,
    });
    setEmail('');
    setGstin('');
    setNotes('');
    setAddress(emptyAddress(c.iso2));
    setDetail(null);
    setFormOpen(true);
  };

  const openEditDrawer = (cust: CustomerWithStats) => {
    const cc = cust.countryCode || cust.addresses[0]?.countryCode || shop?.countryCode || DEFAULT_COUNTRY_CODE;
    const c = resolveCountry(cc);
    const split = cust.phoneNationalNumber
      ? {
          countryCode: cust.phoneCountryCode || c.iso2,
          callingCode: cust.phoneCallingCode || c.callingCode,
          nationalNumber: cust.phoneNationalNumber,
        }
      : splitPhoneInput(cust.phone, c.iso2);
    const primaryAddr = cust.addresses[0];
    setEditingId(cust.id);
    setSubmitted(false);
    setName(cust.name);
    setCountryCode(c.iso2);
    setPhoneState({
      countryCode: split.countryCode,
      callingCode: split.callingCode,
      nationalNumber: split.nationalNumber,
      formatted: buildDisplayPhone(split.callingCode, split.nationalNumber, cust.phone),
      valid: Boolean(split.nationalNumber),
    });
    setEmail(cust.email || '');
    setGstin(cust.gstin || '');
    setNotes(cust.notes || '');
    setAddress(
      primaryAddr
        ? {
            label: primaryAddr.label || 'Primary',
            line1: primaryAddr.line1 || '',
            area: primaryAddr.area || '',
            landmark: primaryAddr.landmark || '',
            city: primaryAddr.city || '',
            district: primaryAddr.district || '',
            state: primaryAddr.state || '',
            postalCode: primaryAddr.postalCode || '',
            country: primaryAddr.country || c.name,
            countryCode: primaryAddr.countryCode || c.iso2,
          }
        : emptyAddress(c.iso2)
    );
    setDetail(null);
    setFormOpen(true);
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (!name.trim()) {
      toast('error', 'Name required', 'Enter the customer full name.');
      return;
    }
    if (!phoneState.nationalNumber || !phoneState.valid) {
      toast('error', 'Invalid phone number', phoneState.error || 'Enter a valid phone number.');
      return;
    }
    if (countryCode === 'IN' && gstin.trim() && !validateGstin(gstin)) {
      toast('error', 'Invalid GSTIN', 'Enter a valid 15-character GSTIN.');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        countryCode,
        phone: phoneState.formatted,
        phoneCountryCode: phoneState.countryCode,
        phoneCallingCode: phoneState.callingCode,
        phoneNationalNumber: phoneState.nationalNumber,
        email: email.trim() || '',
        gstin: countryCode === 'IN' && gstin.trim() ? gstin.trim().toUpperCase() : '',
        notes: notes.trim(),
        addresses: [
          {
            label: address.label?.trim() || 'Primary',
            line1: address.line1.trim(),
            area: address.area?.trim() || undefined,
            landmark: address.landmark?.trim() || undefined,
            city: address.city.trim(),
            district: address.district?.trim() || undefined,
            state: address.state.trim(),
            postalCode: address.postalCode.trim(),
            country: address.country || resolveCountry(address.countryCode || countryCode).name,
            countryCode: address.countryCode || countryCode,
            isDefault: true,
          },
        ],
      };

      if (editingId) {
        await apiRequest(`/customers/${editingId}`, {
          method: 'PATCH',
          body: payload,
        });
        toast('success', 'Customer updated', `${name.trim()} saved successfully.`);
      } else {
        await apiRequest('/customers', {
          method: 'POST',
          body: payload,
        });
        toast('success', 'Customer registered', `${name.trim()} is ready for ordering.`);
      }
      setFormOpen(false);
      await load();
    } catch (err) {
      toast('error', editingId ? 'Update failed' : 'Registration failed', err instanceof Error ? err.message : 'Check required fields.');
    } finally {
      setSaving(false);
    }
  };

  // Inline Register / Edit Customer Workspace
  if (formOpen) {
    return (
      <div className="space-y-5">
        <div className="space-y-3">
          <button
            type="button"
            onClick={() => setFormOpen(false)}
            className="inline-flex items-center gap-1.5 text-[13px] font-medium text-ink-secondary hover:text-ink cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to customers
          </button>
          <PageHeader
            title={editingId ? 'Edit customer' : 'Register customer'}
            subtitle={
              editingId
                ? 'Saved country settings are preserved unless you change them.'
                : 'Save contact details and default delivery address.'
            }
          />
        </div>

        <form id="customer-form" onSubmit={handleSave} className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
            <section className="border border-line rounded-lg bg-surface p-5 space-y-4">
              <h2 className="text-[15px] font-semibold text-ink">Contact &amp; identity</h2>
              <div>
                <label className={labelClass}>Full name</label>
                <input required value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
              </div>

              <CountrySelect
                label="Country"
                value={countryCode}
                onChange={(nextCountry) => {
                  setCountryCode(nextCountry.iso2);
                  setPhoneState((prev) => ({
                    ...prev,
                    countryCode: nextCountry.iso2,
                    callingCode: nextCountry.callingCode,
                  }));
                  setAddress((prev) => ({
                    ...prev,
                    countryCode: nextCountry.iso2,
                    country: nextCountry.name,
                    state: nextCountry.iso2 === prev.countryCode ? prev.state : '',
                  }));
                }}
              />

              <PhoneInput
                label="Phone number"
                required
                countryCode={phoneState.countryCode}
                nationalNumber={phoneState.nationalNumber}
                onChange={setPhoneState}
                showValidationError={submitted}
              />

              <div>
                <label className={labelClass}>Email (optional)</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="customer@example.in"
                  className={inputClass}
                />
              </div>

              {countryCode === 'IN' && (
                <div>
                  <label className={labelClass}>GSTIN (optional)</label>
                  <input
                    value={gstin}
                    maxLength={15}
                    onChange={(e) => setGstin(e.target.value.toUpperCase())}
                    placeholder="27AAACK1120D1Z5"
                    className={`${inputClass} font-mono uppercase`}
                  />
                </div>
              )}

              <div>
                <label className={labelClass}>Notes</label>
                <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} className={inputClass} />
              </div>
            </section>

            <section className="border border-line rounded-lg bg-surface p-5 space-y-4">
              <h2 className="text-[15px] font-semibold text-ink">Delivery address</h2>
              <SmartAddressForm
                value={address}
                onChange={setAddress}
                showLabel
                showCountry
                onCountryChange={(nextCountry) => {
                  setCountryCode(nextCountry.iso2);
                }}
              />
            </section>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-line">
            <button type="button" onClick={() => setFormOpen(false)} className={btnSecondary}>
              Cancel
            </button>
            <button type="submit" disabled={saving} className={btnPrimary}>
              {saving ? 'Saving...' : editingId ? 'Save changes' : 'Save customer'}
            </button>
          </div>
        </form>
      </div>
    );
  }

  // Inline Customer Detail View
  if (detail) {
    return (
      <div className="space-y-5">
        <button
          type="button"
          onClick={() => setDetail(null)}
          className="inline-flex items-center gap-1.5 text-[13px] font-medium text-ink-secondary hover:text-ink cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to customers
        </button>

        <PageHeader
          title={detail.customer.name}
          subtitle={`${buildDisplayPhone(
            detail.customer.phoneCallingCode,
            detail.customer.phoneNationalNumber,
            detail.customer.phone
          )}${detail.customer.email ? ` · ${detail.customer.email}` : ''}`}
          actions={
            canEdit ? (
              <button onClick={() => openEditDrawer(detail.customer)} className={btnSecondary}>
                <Pencil className="w-3.5 h-3.5" />
                Edit customer
              </button>
            ) : undefined
          }
        />

        <section className="grid grid-cols-1 sm:grid-cols-3 border border-line rounded-lg bg-surface divide-y sm:divide-y-0 sm:divide-x divide-line">
          <div className="p-4">
            <p className="text-[12px] text-ink-secondary">Orders</p>
            <p className="mt-1 text-[20px] font-mono font-semibold tabular-nums">
              {detail.customer.orderCount}
            </p>
          </div>
          <div className="p-4">
            <p className="text-[12px] text-ink-secondary">Total purchase value</p>
            <p className="mt-1 text-[20px] font-mono font-semibold tabular-nums">
              {formatMoney(detail.customer.totalSpent, currency, locale)}
            </p>
          </div>
          <div className="p-4">
            <p className="text-[12px] text-ink-secondary">Country</p>
            <p className="mt-1 text-[15px] font-medium text-ink">
              {resolveCountry(detail.customer.countryCode || detail.customer.addresses[0]?.countryCode || 'IN').flag}{' '}
              {resolveCountry(detail.customer.countryCode || detail.customer.addresses[0]?.countryCode || 'IN').name}
            </p>
          </div>
        </section>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
          <section className="border border-line rounded-lg bg-surface p-5 space-y-4">
            <h2 className="text-[15px] font-semibold text-ink">Delivery addresses</h2>
            <div className="space-y-2.5">
              {detail.customer.addresses.map((a) => (
                <div key={a.id} className="p-3.5 border border-line rounded-md text-[13px]">
                  <p className="font-medium text-ink">
                    {a.label}
                    {a.isDefault && <span className="ml-2 text-[11.5px] font-normal text-ink-secondary">Default</span>}
                  </p>
                  <p className="text-ink-secondary mt-0.5">
                    {[a.line1, a.area, a.landmark ? `(${a.landmark})` : ''].filter(Boolean).join(', ')}
                  </p>
                  <p className="text-ink-secondary">
                    {[a.city, a.district && a.district !== a.city ? a.district : '', a.state]
                      .filter(Boolean)
                      .join(', ')}{' '}
                    {a.postalCode} · {a.country || resolveCountry(a.countryCode || 'IN').name}
                  </p>
                </div>
              ))}
            </div>

            {detail.customer.gstin && (
              <div className="pt-3 border-t border-line text-[13px]">
                <p className="text-[12px] text-ink-secondary">GSTIN</p>
                <p className="mt-0.5 font-mono text-ink">{detail.customer.gstin}</p>
              </div>
            )}

            {detail.customer.notes && (
              <div className="pt-3 border-t border-line text-[13px]">
                <p className="text-[12px] text-ink-secondary">Notes</p>
                <p className="mt-0.5 text-ink-secondary">{detail.customer.notes}</p>
              </div>
            )}
          </section>

          <section className="border border-line rounded-lg bg-surface p-5 space-y-3">
            <h2 className="text-[15px] font-semibold text-ink">Order history ({detail.orders.length})</h2>
            {detail.orders.length === 0 ? (
              <p className="text-[13px] text-ink-secondary">No orders placed yet.</p>
            ) : (
              <div className="border border-line rounded-lg divide-y divide-line">
                {detail.orders.map((o) => (
                  <button
                    key={o.id}
                    onClick={() => {
                      setDetail(null);
                      onOpenOrder(o.id);
                    }}
                    className="w-full px-4 py-3 flex items-center justify-between gap-3 hover:bg-surface-muted/60 transition-colors cursor-pointer text-left"
                  >
                    <div>
                      <p className="font-mono text-[13px] font-medium text-ink">{o.orderNumber}</p>
                      <p className="text-[12px] text-ink-secondary">
                        {formatDate(o.createdAt, dateFormat, timezone)}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="font-mono text-[13px] tabular-nums text-ink">
                        {formatMoney(o.totalAmount, o.currency || currency, o.locale || locale)}
                      </p>
                      <StatusText status={o.status} className="text-[12px]" />
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Customers"
        subtitle="Manage customer contact details, delivery addresses, and order history."
        actions={
          canEdit && (
            <button onClick={openCreateDrawer} className={btnPrimary}>
              <Plus className="w-4 h-4" />
              New customer
            </button>
          )
        }
      />

      <div className="relative max-w-md">
        <Search className="w-4 h-4 text-ink-secondary absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search name, phone, or email..."
          className={`${inputClass} pl-9`}
        />
      </div>

      {error && <ErrorBanner message={error} onRetry={load} />}

      {loading ? (
        <TableSkeleton rows={6} />
      ) : customers.length === 0 ? (
        <EmptyState
          title="No customers found"
          description="Register a customer to start creating and tracking orders."
          action={
            canEdit ? (
              <button onClick={openCreateDrawer} className={btnPrimary}>
                New customer
              </button>
            ) : undefined
          }
        />
      ) : (
        <div className="border border-line rounded-lg bg-surface">
          <div className="hidden lg:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-line text-[12px] text-ink-secondary font-medium">
                  <th className="py-3 px-4">Customer</th>
                  <th className="py-3 px-3">Phone</th>
                  <th className="py-3 px-3">Location</th>
                  <th className="py-3 px-3 text-right">Orders</th>
                  <th className="py-3 px-3 text-right">Total spent</th>
                  <th className="py-3 px-4 text-right">Last order</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line text-[13.5px]">
                {customers.map((c) => {
                  const addr = c.addresses[0];
                  const displayPhone = buildDisplayPhone(c.phoneCallingCode, c.phoneNationalNumber, c.phone);
                  const loc = addr
                    ? [addr.city, addr.state, addr.countryCode && addr.countryCode !== 'IN' ? addr.countryCode : '']
                        .filter(Boolean)
                        .join(', ')
                    : '-';
                  return (
                    <tr
                      key={c.id}
                      onClick={() => openCustomer(c.id)}
                      className="hover:bg-surface-muted/60 transition-colors cursor-pointer"
                    >
                      <td className="py-3 px-4">
                        <p className="font-medium text-ink">{c.name}</p>
                        <p className="text-[12px] text-ink-secondary">{c.email || '-'}</p>
                      </td>
                      <td className="py-3 px-3 font-mono text-[12.5px] text-ink-secondary whitespace-nowrap">
                        {displayPhone}
                      </td>
                      <td className="py-3 px-3 text-ink-secondary whitespace-nowrap">{loc}</td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-ink">{c.orderCount}</td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-ink">
                        {formatMoney(c.totalSpent, currency, locale)}
                      </td>
                      <td className="py-3 px-4 text-right text-[12.5px] text-ink-secondary whitespace-nowrap">
                        {formatDate(c.lastOrderAt, dateFormat, timezone)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="lg:hidden divide-y divide-line">
            {customers.map((c) => {
              const addr = c.addresses[0];
              const displayPhone = buildDisplayPhone(c.phoneCallingCode, c.phoneNationalNumber, c.phone);
              const loc = addr ? [addr.city, addr.state].filter(Boolean).join(', ') : '-';
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => openCustomer(c.id)}
                  className="w-full text-left px-4 py-3.5 space-y-1 hover:bg-surface-muted/60 transition-colors cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-3">
                    <p className="font-medium text-ink text-[13.5px] truncate">{c.name}</p>
                    <p className="font-mono tabular-nums text-[13px] text-ink shrink-0">
                      {formatMoney(c.totalSpent, currency, locale)}
                    </p>
                  </div>
                  <p className="font-mono text-[12px] text-ink-secondary truncate">{displayPhone}</p>
                  <div className="flex items-center justify-between gap-3 text-[12px] text-ink-secondary">
                    <span className="truncate">{loc}</span>
                    <span className="shrink-0">
                      {c.orderCount} order{c.orderCount === 1 ? '' : 's'}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
