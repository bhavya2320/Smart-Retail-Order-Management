import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Loader2, MapPin, Search } from 'lucide-react';
import {
  DEFAULT_COUNTRY_CODE,
  getCountryByIso2,
  getStatesForCountry,
  resolveCountry,
  searchCountries,
  COUNTRIES,
  type CountryConfig,
} from '../../shared/countries.ts';
import {
  stripLeadingCallingCode,
  validateAndFormatPhone,
  validateIndianPinCode,
} from '../../shared/localization.ts';
import { inputClass, labelClass } from './ui.tsx';

function useOutsideClose(ref: React.RefObject<HTMLElement | null>, open: boolean, onClose: () => void) {
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [ref, open, onClose]);
}

export function CountrySelect({
  value,
  onChange,
  label,
  disabled,
  className = '',
}: {
  value: string;
  onChange: (country: CountryConfig) => void;
  label?: string;
  disabled?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useOutsideClose(wrapRef, open, () => setOpen(false));

  useEffect(() => {
    if (open) {
      setQuery('');
      window.setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);

  const selected = resolveCountry(value || DEFAULT_COUNTRY_CODE);
  const filtered = useMemo(() => (query.trim() ? searchCountries(query) : COUNTRIES), [query]);

  return (
    <div ref={wrapRef} className={`relative ${className}`}>
      {label && <label className={labelClass}>{label}</label>}
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        className={`${inputClass} flex items-center justify-between gap-2 text-left cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed`}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span className="flex items-center gap-2 min-w-0">
          <span className="text-[15px] leading-none shrink-0" aria-hidden="true">
            {selected.flag}
          </span>
          <span className="truncate font-medium text-ink">{selected.name}</span>
          <span className="text-[12px] text-ink-secondary font-mono shrink-0">{selected.callingCode}</span>
        </span>
        <ChevronDown className={`w-4 h-4 text-ink-secondary shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div
          className="absolute left-0 right-0 mt-1.5 z-50 bg-surface border border-line rounded-lg overflow-hidden shadow-sm"
          role="listbox"
        >
          <div className="p-2 border-b border-line relative">
            <Search className="w-3.5 h-3.5 text-ink-secondary absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search country or code..."
              className="w-full pl-8 pr-2.5 py-1.5 text-[13px] bg-surface-muted border border-line rounded-md text-ink placeholder:text-ink-secondary/70 focus:outline-none focus:border-accent"
            />
          </div>
          <div className="max-h-64 overflow-y-auto divide-y divide-line/60">
            {filtered.length === 0 ? (
              <div className="px-3 py-4 text-[12.5px] text-ink-secondary text-center">No matching countries</div>
            ) : (
              filtered.map((country) => {
                const active = country.iso2 === selected.iso2;
                return (
                  <button
                    key={country.iso2}
                    type="button"
                    role="option"
                    aria-selected={active}
                    onClick={() => {
                      onChange(country);
                      setOpen(false);
                    }}
                    className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 text-[13px] hover:bg-surface-muted transition-colors cursor-pointer ${
                      active ? 'bg-accent/5' : ''
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span className="text-[15px] leading-none shrink-0" aria-hidden="true">
                        {country.flag}
                      </span>
                      <span className="truncate text-ink">{country.name}</span>
                      <span className="text-[11.5px] text-ink-secondary font-mono shrink-0">{country.iso2}</span>
                    </span>
                    <span className="flex items-center gap-2 shrink-0 text-[12px] font-mono text-ink-secondary">
                      <span>{country.callingCode}</span>
                      {active && <Check className="w-3.5 h-3.5 text-accent" />}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export interface PhoneValue {
  countryCode: string;
  callingCode: string;
  nationalNumber: string;
  formatted: string;
  valid: boolean;
  error?: string;
}

export function PhoneInput({
  countryCode,
  nationalNumber,
  onChange,
  label = 'Phone',
  required = false,
  disabled = false,
  placeholder,
  showValidationError = false,
}: {
  countryCode: string;
  nationalNumber: string;
  onChange: (value: PhoneValue) => void;
  label?: string;
  required?: boolean;
  disabled?: boolean;
  placeholder?: string;
  showValidationError?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [touched, setTouched] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useOutsideClose(wrapRef, open, () => setOpen(false));

  useEffect(() => {
    if (open) {
      setQuery('');
      window.setTimeout(() => searchRef.current?.focus(), 0);
    }
  }, [open]);

  const country = getCountryByIso2(countryCode) || resolveCountry(DEFAULT_COUNTRY_CODE);
  const filtered = useMemo(() => (query.trim() ? searchCountries(query) : COUNTRIES), [query]);

  const cleanNational = stripLeadingCallingCode(nationalNumber || '', country.callingCode);
  const validation = useMemo(
    () => (cleanNational ? validateAndFormatPhone(cleanNational, country.iso2) : null),
    [cleanNational, country.iso2]
  );

  const emit = (nextCountry: CountryConfig, rawInput: string) => {
    const stripped = stripLeadingCallingCode(rawInput, nextCountry.callingCode).replace(/[^\d\s()-]/g, '');
    const digitsOnly = stripped.replace(/\D/g, '');
    if (!digitsOnly) {
      onChange({
        countryCode: nextCountry.iso2,
        callingCode: nextCountry.callingCode,
        nationalNumber: '',
        formatted: '',
        valid: !required,
        error: required ? 'Phone number is required.' : undefined,
      });
      return;
    }
    const res = validateAndFormatPhone(digitsOnly, nextCountry.iso2);
    onChange({
      countryCode: nextCountry.iso2,
      callingCode: nextCountry.callingCode,
      nationalNumber: res.nationalNumber,
      formatted: res.valid ? res.e164 : `${nextCountry.callingCode} ${res.nationalNumber}`,
      valid: res.valid,
      error: res.error,
    });
  };

  const displayError = (touched || showValidationError) && validation && !validation.valid ? validation.error : undefined;

  return (
    <div ref={wrapRef} className="relative">
      {label && (
        <label className={labelClass}>
          {label}
          {required ? '' : ' (optional)'}
        </label>
      )}
      <div
        className={`flex items-stretch rounded-md border bg-surface transition-colors ${
          displayError ? 'border-red-500' : 'border-line focus-within:border-accent'
        }`}
      >
        <button
          type="button"
          disabled={disabled}
          onClick={() => setOpen((o) => !o)}
          className="px-2.5 flex items-center gap-1.5 border-r border-line text-[13px] font-mono text-ink hover:bg-surface-muted transition-colors shrink-0 cursor-pointer rounded-l-md min-h-[38px]"
          aria-label={`Select calling code (${country.name} ${country.callingCode})`}
        >
          <span className="text-[14px] leading-none" aria-hidden="true">
            {country.flag}
          </span>
          <span>{country.callingCode}</span>
          <ChevronDown className="w-3.5 h-3.5 text-ink-secondary" />
        </button>
        <input
          type="tel"
          disabled={disabled}
          value={cleanNational}
          onBlur={() => setTouched(true)}
          onChange={(e) => emit(country, e.target.value)}
          placeholder={placeholder || (country.iso2 === 'IN' ? '9820112345' : 'Phone number')}
          className="flex-1 min-w-0 px-3 py-2 text-[13.5px] bg-transparent text-ink placeholder:text-ink-secondary/70 focus:outline-none min-h-[38px]"
        />
      </div>

      {displayError && <p className="mt-1 text-[11.5px] text-red-600 dark:text-red-400">{displayError}</p>}

      {open && (
        <div className="absolute left-0 right-0 mt-1.5 z-50 bg-surface border border-line rounded-lg overflow-hidden shadow-sm">
          <div className="p-2 border-b border-line relative">
            <Search className="w-3.5 h-3.5 text-ink-secondary absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search country or +code..."
              className="w-full pl-8 pr-2.5 py-1.5 text-[13px] bg-surface-muted border border-line rounded-md text-ink placeholder:text-ink-secondary/70 focus:outline-none focus:border-accent"
            />
          </div>
          <div className="max-h-56 overflow-y-auto divide-y divide-line/60">
            {filtered.map((c) => (
              <button
                key={c.iso2}
                type="button"
                onClick={() => {
                  emit(c, cleanNational);
                  setOpen(false);
                }}
                className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 text-[13px] hover:bg-surface-muted transition-colors cursor-pointer ${
                  c.iso2 === country.iso2 ? 'bg-accent/5' : ''
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <span className="text-[14px] leading-none shrink-0" aria-hidden="true">
                    {c.flag}
                  </span>
                  <span className="truncate text-ink">{c.name}</span>
                </span>
                <span className="font-mono text-[12px] text-ink-secondary shrink-0">{c.callingCode}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export interface AddressDraft {
  label?: string;
  line1: string;
  area?: string;
  landmark?: string;
  city: string;
  district?: string;
  state: string;
  postalCode: string;
  country: string;
  countryCode: string;
}

export function SmartAddressForm({
  value,
  onChange,
  showLabel = false,
  showCountry = true,
  showRegion = true,
  compact = false,
  onCountryChange,
}: {
  value: AddressDraft;
  onChange: (next: AddressDraft) => void;
  showLabel?: boolean;
  showCountry?: boolean;
  showRegion?: boolean;
  compact?: boolean;
  onCountryChange?: (country: CountryConfig) => void;
}) {
  const [lookingUp, setLookingUp] = useState(false);
  const [lookupMessage, setLookupMessage] = useState<string | null>(null);
  const [lookupTone, setLookupTone] = useState<'ok' | 'err'>('ok');

  const country = resolveCountry(value.countryCode || DEFAULT_COUNTRY_CODE);
  const regions = useMemo(() => getStatesForCountry(country.iso2), [country.iso2]);
  const isIndia = country.iso2 === 'IN';

  const handlePinLookup = async () => {
    const pin = value.postalCode.trim();
    if (!validateIndianPinCode(pin)) {
      setLookupTone('err');
      setLookupMessage('Enter a valid 6-digit PIN code first.');
      return;
    }
    setLookingUp(true);
    setLookupMessage(null);
    try {
      const res = await fetch(`/api/v1/geo/pincode/${encodeURIComponent(pin)}`);
      const json = (await res.json()) as {
        success: boolean;
        data?: { found: boolean; city?: string; district?: string; state?: string; postOffices?: string[] };
      };
      if (!res.ok || !json.data?.found) {
        setLookupTone('err');
        setLookupMessage('PIN lookup unavailable. Enter city and state manually.');
        return;
      }
      onChange({
        ...value,
        city: json.data.city || value.city,
        district: json.data.district || value.district,
        state: json.data.state || value.state,
        area: value.area || json.data.postOffices?.[0] || '',
      });
      setLookupTone('ok');
      setLookupMessage(
        `Filled ${[json.data.city, json.data.state].filter(Boolean).join(', ')}.`
      );
    } catch {
      setLookupTone('err');
      setLookupMessage('Could not reach PIN lookup. Enter details manually.');
    } finally {
      setLookingUp(false);
    }
  };

  return (
    <div className={compact ? 'space-y-3' : 'space-y-3.5'}>
      {(showLabel || showCountry) && (
        <div className={`grid gap-3 ${showLabel && showCountry ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
          {showLabel && (
            <div>
              <label className={labelClass}>Address label</label>
              <input
                value={value.label || ''}
                onChange={(e) => onChange({ ...value, label: e.target.value })}
                placeholder="Home, Office, Warehouse"
                className={inputClass}
              />
            </div>
          )}
          {showCountry && (
            <CountrySelect
              label="Country"
              value={country.iso2}
              onChange={(nextCountry) => {
                setLookupMessage(null);
                onChange({
                  ...value,
                  countryCode: nextCountry.iso2,
                  country: nextCountry.name,
                  state: nextCountry.iso2 === country.iso2 ? value.state : '',
                  district: nextCountry.iso2 === 'IN' ? value.district : undefined,
                });
                onCountryChange?.(nextCountry);
              }}
            />
          )}
        </div>
      )}

      <div>
        <label className={labelClass}>Street address</label>
        <input
          value={value.line1}
          onChange={(e) => onChange({ ...value, line1: e.target.value })}
          placeholder={isIndia ? 'Flat / House no., Building, Road' : 'Street address, suite or unit'}
          className={inputClass}
        />
      </div>

      {isIndia && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className={labelClass}>Area / Locality (optional)</label>
            <input
              value={value.area || ''}
              onChange={(e) => onChange({ ...value, area: e.target.value })}
              placeholder="e.g., Bandra West"
              className={inputClass}
            />
          </div>
          <div>
            <label className={labelClass}>Landmark (optional)</label>
            <input
              value={value.landmark || ''}
              onChange={(e) => onChange({ ...value, landmark: e.target.value })}
              placeholder="Near metro or crossing"
              className={inputClass}
            />
          </div>
        </div>
      )}

      <div className={`grid grid-cols-1 gap-3 ${showRegion ? 'sm:grid-cols-2' : ''}`}>
        <div>
          <label className={labelClass}>{country.postalLabel}</label>
          <div className="flex gap-2">
            <input
              value={value.postalCode}
              maxLength={isIndia ? 6 : 20}
              onChange={(e) => {
                const raw = isIndia ? e.target.value.replace(/\D/g, '').slice(0, 6) : e.target.value;
                setLookupMessage(null);
                onChange({ ...value, postalCode: raw });
              }}
              placeholder={isIndia ? '400001' : country.postalLabel}
              className={`${inputClass} font-mono`}
            />
            {isIndia && (
              <button
                type="button"
                onClick={() => void handlePinLookup()}
                disabled={lookingUp || value.postalCode.trim().length !== 6}
                className="px-3 text-[12.5px] font-medium border border-line rounded-md bg-surface hover:bg-surface-muted text-ink flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed min-h-[38px]"
                title="Lookup city, district and state from PIN code"
              >
                {lookingUp ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <MapPin className="w-3.5 h-3.5" />}
                Lookup
              </button>
            )}
          </div>
          {lookupMessage && (
            <p
              className={`mt-1 text-[11.5px] ${
                lookupTone === 'ok' ? 'text-emerald-700 dark:text-emerald-400' : 'text-ink-secondary'
              }`}
            >
              {lookupMessage}
            </p>
          )}
          {isIndia && value.postalCode.length > 0 && value.postalCode.length < 6 && (
            <p className="mt-1 text-[11.5px] text-amber-700 dark:text-amber-400">PIN code must be 6 digits.</p>
          )}
        </div>

        {showRegion && (
          <div>
            <label className={labelClass}>{country.regionLabel}</label>
            {regions.length > 0 ? (
              <select
                value={value.state}
                onChange={(e) => onChange({ ...value, state: e.target.value })}
                className={inputClass}
              >
                <option value="">Select {country.regionLabel.toLowerCase()}</option>
                {regions.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            ) : (
              <input
                value={value.state}
                onChange={(e) => onChange({ ...value, state: e.target.value })}
                placeholder={country.regionLabel}
                className={inputClass}
              />
            )}
          </div>
        )}
      </div>

      <div className={`grid gap-3 ${isIndia ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
        <div>
          <label className={labelClass}>{isIndia ? 'City / Town' : 'City'}</label>
          <input
            value={value.city}
            onChange={(e) => onChange({ ...value, city: e.target.value })}
            placeholder={isIndia ? 'Mumbai' : 'City'}
            className={inputClass}
          />
        </div>
        {isIndia && (
          <div>
            <label className={labelClass}>District (optional)</label>
            <input
              value={value.district || ''}
              onChange={(e) => onChange({ ...value, district: e.target.value })}
              placeholder="e.g., Mumbai Suburban"
              className={inputClass}
            />
          </div>
        )}
      </div>
    </div>
  );
}
