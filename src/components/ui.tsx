import { useState, type ReactNode } from 'react';
import { Package, X } from 'lucide-react';
import { humanizeLabel, statusColorClass } from '../lib/api.ts';

export function AppLogo({ className = 'h-6 w-auto' }: { className?: string }) {
  return (
    <img
      src="/brand/vyaparmitra-icon.png"
      alt=""
      aria-hidden="true"
      className={`brand-logo object-contain shrink-0 ${className}`}
    />
  );
}

export function StatusText({ status, className = '' }: { status: string; className?: string }) {
  return (
    <span className={`text-[13px] font-medium whitespace-nowrap ${statusColorClass(status)} ${className}`}>
      {humanizeLabel(status)}
    </span>
  );
}

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between pb-5 border-b border-line">
      <div className="min-w-0">
        <h1 className="text-[22px] sm:text-[24px] font-semibold tracking-tight text-ink leading-tight">
          {title}
        </h1>
        {subtitle && (
          <p className="mt-1 text-[13.5px] text-ink-secondary leading-relaxed">
            {subtitle}
          </p>
        )}
      </div>
      {actions && <div className="flex items-center gap-2 shrink-0 flex-wrap">{actions}</div>}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-14 px-6 border border-dashed border-line rounded-lg bg-surface">
      <Package className="w-6 h-6 text-ink-secondary mb-3" strokeWidth={1.5} />
      <h3 className="text-[15px] font-semibold text-ink">{title}</h3>
      <p className="mt-1 text-[13.5px] text-ink-secondary max-w-sm">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function TableSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="border border-line rounded-lg bg-surface overflow-hidden">
      <div className="divide-y divide-line">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="flex items-center gap-4 px-4 h-[46px] animate-pulse">
            <div className="h-3.5 w-24 bg-surface-muted rounded" />
            <div className="h-3.5 flex-1 bg-surface-muted rounded max-w-xs" />
            <div className="h-3.5 w-20 bg-surface-muted rounded ml-auto" />
            <div className="h-3.5 w-16 bg-surface-muted rounded" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function ErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3 border border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/30 rounded-lg text-[13.5px] text-red-800 dark:text-red-300">
      <span>{message}</span>
      {onRetry && (
        <button
          onClick={onRetry}
          className="px-3 py-1.5 text-xs font-medium bg-surface border border-line text-ink rounded-md hover:bg-surface-muted transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          Retry
        </button>
      )}
    </div>
  );
}

export function Drawer({
  open,
  title,
  subtitle,
  onClose,
  width = 'max-w-2xl',
  children,
  footer,
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  width?: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        className="absolute inset-0 bg-black/35 backdrop-blur-[1px] transition-opacity"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        className={`relative w-full ${width} bg-surface border-l border-line h-full flex flex-col animate-drawer-in`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-line shrink-0">
          <div className="min-w-0">
            <h2 className="text-[17px] font-semibold text-ink truncate">{title}</h2>
            {subtitle && <p className="text-[13px] text-ink-secondary mt-0.5 truncate">{subtitle}</p>}
          </div>
          <button
            onClick={onClose}
            className="p-2 -mr-2 text-ink-secondary hover:text-ink rounded-md hover:bg-surface-muted transition-colors cursor-pointer"
            aria-label="Close panel"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
        {footer && (
          <div className="px-6 py-4 border-t border-line bg-surface shrink-0 flex items-center justify-end gap-2">
            {footer}
          </div>
        )}
      </aside>
    </div>
  );
}

export function Modal({
  open,
  title,
  subtitle,
  onClose,
  maxWidth = 'max-w-lg',
  children,
  footer,
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  maxWidth?: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div
        className="absolute inset-0 bg-black/40 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        className={`relative w-full ${maxWidth} bg-surface border border-line rounded-t-xl sm:rounded-lg flex flex-col max-h-[92vh] sm:max-h-[90vh] animate-page-in`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-line shrink-0">
          <div className="min-w-0">
            <h2 className="text-[16px] font-semibold text-ink">{title}</h2>
            {subtitle && <p className="text-[12.5px] text-ink-secondary mt-0.5">{subtitle}</p>}
          </div>
          <button
            onClick={onClose}
            className="p-1.5 -mr-1.5 text-ink-secondary hover:text-ink rounded-md hover:bg-surface-muted transition-colors cursor-pointer"
            aria-label="Close dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && (
          <div className="px-5 py-3.5 border-t border-line flex flex-wrap items-center justify-end gap-2 shrink-0">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

export function ProductThumb({
  imageUrl,
  name,
  category,
  size = 'md',
}: {
  imageUrl?: string;
  name: string;
  category?: string;
  size?: 'sm' | 'md' | 'lg';
}) {
  const [failed, setFailed] = useState(false);
  const dims =
    size === 'sm' ? 'w-9 h-9 text-[11px]' : size === 'lg' ? 'w-24 h-24 text-[18px]' : 'w-11 h-11 text-[12px]';
  const initials = name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('');

  if (imageUrl && !failed) {
    return (
      <img
        src={imageUrl}
        alt={name}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={`${dims} rounded-md object-cover bg-surface-muted border border-line shrink-0`}
      />
    );
  }

  const label = category ? category.slice(0, 2).toUpperCase() : initials || 'PR';
  return (
    <div
      className={`${dims} rounded-md bg-surface-muted border border-line text-ink-secondary font-mono font-medium flex items-center justify-center shrink-0 select-none`}
      aria-label={name}
    >
      {initials || label}
    </div>
  );
}

export const btnPrimary =
  'inline-flex items-center justify-center gap-1.5 px-4 py-2 text-[13px] font-medium text-white bg-accent hover:bg-accent-hover rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed min-h-[38px]';
export const btnSecondary =
  'inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-[13px] font-medium text-ink bg-surface hover:bg-surface-muted border border-line rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed min-h-[38px]';
export const btnDanger =
  'inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-[13px] font-medium text-white bg-red-600 hover:bg-red-700 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed min-h-[38px]';
export const inputClass =
  'w-full px-3 py-2 text-[13.5px] bg-surface border border-line rounded-md text-ink placeholder:text-ink-secondary/70 focus:border-accent transition-colors min-h-[38px]';
export const labelClass = 'block text-[12.5px] font-medium text-ink-secondary mb-1.5';
