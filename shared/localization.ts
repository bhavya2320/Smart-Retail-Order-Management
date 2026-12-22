import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js';
import {
  DEFAULT_COUNTRY_CODE,
  DEFAULT_CURRENCY_CODE,
  DEFAULT_DATE_FORMAT,
  DEFAULT_LOCALE,
  DEFAULT_TIMEZONE,
  findIndianStateByNameOrCode,
  getCountryByIso2,
  getCurrencyMeta,
} from './countries.ts';
import type { Shop, TaxBreakdown } from './types.ts';

const ZERO_DECIMAL_CURRENCIES = new Set(['JPY', 'KRW', 'VND', 'IDR', 'KHR']);
const THREE_DECIMAL_CURRENCIES = new Set(['KWD', 'OMR', 'BHD']);

function resolveFormattingLocale(currencyCode: string, explicitLocale?: string): string {
  if (explicitLocale) return explicitLocale;
  const meta = getCurrencyMeta(currencyCode);
  return meta.sampleLocale || DEFAULT_LOCALE;
}

/**
 * Shared locale-aware currency formatter.
 * India (INR): ₹1,000, ₹10,000, ₹1,00,000, ₹1,00,00,000 (shows paise only when fractional).
 * USA (USD): $1,000.00. UK (GBP): £1,000.00.
 */
export function formatMoney(
  amount: number,
  currencyCode: string = DEFAULT_CURRENCY_CODE,
  locale?: string
): string {
  const safeCurrency = (currencyCode || DEFAULT_CURRENCY_CODE).toUpperCase();
  const safeAmount = Number.isFinite(amount) ? amount : 0;
  const effectiveLocale = resolveFormattingLocale(safeCurrency, locale);

  let minFrac = 2;
  let maxFrac = 2;
  if (ZERO_DECIMAL_CURRENCIES.has(safeCurrency)) {
    minFrac = 0;
    maxFrac = 0;
  } else if (THREE_DECIMAL_CURRENCIES.has(safeCurrency)) {
    minFrac = 3;
    maxFrac = 3;
  } else if (safeCurrency === 'INR') {
    const hasPaise = Math.abs(safeAmount - Math.round(safeAmount)) > 0.0001;
    minFrac = hasPaise ? 2 : 0;
    maxFrac = 2;
  }

  try {
    return new Intl.NumberFormat(effectiveLocale, {
      style: 'currency',
      currency: safeCurrency,
      minimumFractionDigits: minFrac,
      maximumFractionDigits: maxFrac,
    }).format(safeAmount);
  } catch {
    const meta = getCurrencyMeta(safeCurrency);
    return `${meta.symbol}${safeAmount.toFixed(maxFrac)}`;
  }
}

export function formatCompactMoney(
  amount: number,
  currencyCode: string = DEFAULT_CURRENCY_CODE,
  locale?: string
): string {
  const safeCurrency = (currencyCode || DEFAULT_CURRENCY_CODE).toUpperCase();
  const safeAmount = Number.isFinite(amount) ? amount : 0;
  const effectiveLocale = resolveFormattingLocale(safeCurrency, locale);
  const symbol = getCurrencyMeta(safeCurrency).symbol;
  try {
    return new Intl.NumberFormat(effectiveLocale, {
      style: 'currency',
      currency: safeCurrency,
      notation: 'compact',
      maximumFractionDigits: 1,
    }).format(safeAmount);
  } catch {
    return `${symbol}${Math.round(safeAmount)}`;
  }
}

export function formatNumber(value: number, locale: string = DEFAULT_LOCALE): string {
  const safe = Number.isFinite(value) ? value : 0;
  try {
    return new Intl.NumberFormat(locale).format(safe);
  } catch {
    return String(safe);
  }
}

export function formatDate(
  iso?: string,
  dateFormat: 'DD/MM/YYYY' | 'MM/DD/YYYY' | 'YYYY-MM-DD' = DEFAULT_DATE_FORMAT,
  timezone: string = DEFAULT_TIMEZONE
): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone || DEFAULT_TIMEZONE,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).formatToParts(d);
    const day = parts.find((p) => p.type === 'day')?.value || '01';
    const month = parts.find((p) => p.type === 'month')?.value || '01';
    const year = parts.find((p) => p.type === 'year')?.value || '2000';
    if (dateFormat === 'MM/DD/YYYY') return `${month}/${day}/${year}`;
    if (dateFormat === 'YYYY-MM-DD') return `${year}-${month}-${day}`;
    return `${day}/${month}/${year}`;
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

export function formatDateTime(
  iso?: string,
  dateFormat: 'DD/MM/YYYY' | 'MM/DD/YYYY' | 'YYYY-MM-DD' = DEFAULT_DATE_FORMAT,
  timezone: string = DEFAULT_TIMEZONE
): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  const datePart = formatDate(iso, dateFormat, timezone);
  try {
    const timePart = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone || DEFAULT_TIMEZONE,
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(d);
    return `${datePart}, ${timePart.toUpperCase()}`;
  } catch {
    return datePart;
  }
}

export interface ParsedPhoneResult {
  valid: boolean;
  countryCode: string;
  callingCode: string;
  nationalNumber: string;
  formattedNational: string;
  e164: string;
  error?: string;
}

export function stripLeadingCallingCode(raw: string, callingCode: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const codeDigits = callingCode.replace(/\D/g, '');
  if (trimmed.startsWith(callingCode)) {
    return trimmed.slice(callingCode.length).trim();
  }
  if (trimmed.startsWith('+') && codeDigits) {
    const afterPlus = trimmed.slice(1).trim();
    if (afterPlus.startsWith(codeDigits)) {
      return afterPlus.slice(codeDigits.length).trim();
    }
  }
  return trimmed;
}

export function splitPhoneInput(
  raw: string | undefined,
  fallbackCountryCode: string = DEFAULT_COUNTRY_CODE
): { countryCode: string; callingCode: string; nationalNumber: string } {
  const fallback = getCountryByIso2(fallbackCountryCode) || getCountryByIso2(DEFAULT_COUNTRY_CODE)!;
  if (!raw || !raw.trim()) {
    return { countryCode: fallback.iso2, callingCode: fallback.callingCode, nationalNumber: '' };
  }
  const trimmed = raw.trim();
  if (trimmed.startsWith('+')) {
    const parsed = parsePhoneNumberFromString(trimmed);
    if (parsed && parsed.country) {
      const matched = getCountryByIso2(parsed.country);
      if (matched) {
        return {
          countryCode: matched.iso2,
          callingCode: matched.callingCode,
          nationalNumber: String(parsed.nationalNumber),
        };
      }
    }
  }
  const stripped = stripLeadingCallingCode(trimmed, fallback.callingCode);
  return {
    countryCode: fallback.iso2,
    callingCode: fallback.callingCode,
    nationalNumber: stripped.replace(/[^\d]/g, ''),
  };
}

export function validateAndFormatPhone(
  input: string,
  countryIso2: string = DEFAULT_COUNTRY_CODE
): ParsedPhoneResult {
  const country = getCountryByIso2(countryIso2) || getCountryByIso2(DEFAULT_COUNTRY_CODE)!;
  const cleanedNational = stripLeadingCallingCode(input || '', country.callingCode);
  const digits = cleanedNational.replace(/\D/g, '');

  if (!digits) {
    return {
      valid: false,
      countryCode: country.iso2,
      callingCode: country.callingCode,
      nationalNumber: '',
      formattedNational: '',
      e164: '',
      error: 'Phone number is required.',
    };
  }

  // Strict Indian mobile validation check (10 digits starting 6-9) while also supporting landlines via libphonenumber-js
  if (country.iso2 === 'IN') {
    if (digits.length === 10 && !/^[6-9]\d{9}$/.test(digits)) {
      return {
        valid: false,
        countryCode: 'IN',
        callingCode: '+91',
        nationalNumber: digits,
        formattedNational: digits,
        e164: `+91${digits}`,
        error: 'Enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9.',
      };
    }
    if (digits.length < 10 || digits.length > 11) {
      return {
        valid: false,
        countryCode: 'IN',
        callingCode: '+91',
        nationalNumber: digits,
        formattedNational: digits,
        e164: `+91${digits}`,
        error: 'Enter a valid 10-digit Indian mobile number.',
      };
    }
  }

  const parsed = parsePhoneNumberFromString(digits, country.iso2 as CountryCode);
  if (!parsed || !parsed.isValid()) {
    return {
      valid: false,
      countryCode: country.iso2,
      callingCode: country.callingCode,
      nationalNumber: digits,
      formattedNational: digits,
      e164: `${country.callingCode}${digits}`,
      error: `Enter a valid ${country.name} phone number (${country.callingCode}).`,
    };
  }

  const nationalDigits = String(parsed.nationalNumber);
  return {
    valid: true,
    countryCode: country.iso2,
    callingCode: country.callingCode,
    nationalNumber: nationalDigits,
    formattedNational: parsed.formatNational(),
    e164: `${country.callingCode} ${nationalDigits}`,
  };
}

export function buildDisplayPhone(
  callingCode?: string,
  nationalNumber?: string,
  fallbackRaw?: string
): string {
  if (callingCode && nationalNumber) {
    const cleanNational = stripLeadingCallingCode(nationalNumber, callingCode);
    return `${callingCode} ${cleanNational}`.trim();
  }
  return fallbackRaw || '';
}

export function validateIndianPinCode(pin: string): boolean {
  return /^[1-9][0-9]{5}$/.test(pin.trim());
}

export function validateGstin(gstin: string): boolean {
  const clean = gstin.trim().toUpperCase();
  if (!clean) return true;
  return /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/.test(clean);
}

function roundCurrency(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Configurable tax calculation supporting Indian GST (CGST+SGST intra-state / IGST inter-state)
 * and standard flat tax for non-GST or non-Indian stores.
 */
export function calculateOrderTax(params: {
  taxableAmount: number;
  shop: Pick<Shop, 'countryCode' | 'state' | 'taxRatePercent' | 'gstEnabled' | 'gstRegistered' | 'gstin'>;
  deliveryCountryCode?: string;
  deliveryState?: string;
  overrideTaxRatePercent?: number;
}): { taxRatePercent: number; taxAmount: number; taxBreakdown: TaxBreakdown } {
  const taxable = Math.max(0, params.taxableAmount);
  const rate = Math.max(0, params.overrideTaxRatePercent ?? params.shop.taxRatePercent ?? 0);
  const shopCountry = (params.shop.countryCode || DEFAULT_COUNTRY_CODE).toUpperCase();
  const destCountry = (params.deliveryCountryCode || shopCountry).toUpperCase();
  const useGst = Boolean(params.shop.gstEnabled ?? (shopCountry === 'IN' && params.shop.gstRegistered));

  if (!useGst || rate === 0) {
    const taxAmount = roundCurrency(taxable * (rate / 100));
    return {
      taxRatePercent: rate,
      taxAmount,
      taxBreakdown: {
        taxType: rate === 0 ? 'none' : 'standard',
        placeOfSupply: params.deliveryState || params.shop.state || undefined,
      },
    };
  }

  if (shopCountry === 'IN' && destCountry !== 'IN') {
    return {
      taxRatePercent: 0,
      taxAmount: 0,
      taxBreakdown: {
        taxType: 'export_zero',
        igstRatePercent: 0,
        igstAmount: 0,
        placeOfSupply: destCountry,
        gstin: params.shop.gstin || undefined,
      },
    };
  }

  if (shopCountry === 'IN') {
    const shopState = findIndianStateByNameOrCode(params.shop.state);
    const destState = findIndianStateByNameOrCode(params.deliveryState || params.shop.state);
    const isSameState =
      shopState && destState
        ? shopState.gstCode === destState.gstCode
        : (params.shop.state || '').trim().toLowerCase() === (params.deliveryState || params.shop.state || '').trim().toLowerCase();

    const taxAmount = roundCurrency(taxable * (rate / 100));

    if (isSameState) {
      const halfRate = roundCurrency(rate / 2);
      const cgstAmount = roundCurrency(taxAmount / 2);
      const sgstAmount = roundCurrency(taxAmount - cgstAmount);
      return {
        taxRatePercent: rate,
        taxAmount,
        taxBreakdown: {
          taxType: 'gst_intrastate',
          cgstRatePercent: halfRate,
          cgstAmount,
          sgstRatePercent: halfRate,
          sgstAmount,
          placeOfSupply: destState?.name || params.deliveryState || params.shop.state || undefined,
          gstin: params.shop.gstin || undefined,
        },
      };
    }

    return {
      taxRatePercent: rate,
      taxAmount,
      taxBreakdown: {
        taxType: 'gst_interstate',
        igstRatePercent: rate,
        igstAmount: taxAmount,
        placeOfSupply: destState?.name || params.deliveryState || undefined,
        gstin: params.shop.gstin || undefined,
      },
    };
  }

  const taxAmount = roundCurrency(taxable * (rate / 100));
  return {
    taxRatePercent: rate,
    taxAmount,
    taxBreakdown: {
      taxType: 'standard',
      placeOfSupply: params.deliveryState || params.shop.state || undefined,
    },
  };
}
