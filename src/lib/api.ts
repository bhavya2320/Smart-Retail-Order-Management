export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

// Access token stays strictly in JS memory (never localStorage or sessionStorage)
let inMemoryAccessToken: string | null = null;
let refreshPromise: Promise<boolean> | null = null;
let onUnauthorizedHandler: (() => void) | null = null;

export function setAccessToken(token: string | null): void {
  inMemoryAccessToken = token;
}

export function getAccessToken(): string | null {
  return inMemoryAccessToken;
}

export function setOnUnauthorized(handler: (() => void) | null): void {
  onUnauthorizedHandler = handler;
}

export interface RefreshResponsePayload {
  user: import('../../shared/types.ts').User;
  shop: import('../../shared/types.ts').Shop;
  accessToken: string;
}

let onSessionRefreshed: ((payload: RefreshResponsePayload) => void) | null = null;

export function setOnSessionRefreshed(handler: ((payload: RefreshResponsePayload) => void) | null): void {
  onSessionRefreshed = handler;
}

async function tryRefreshSession(): Promise<boolean> {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    try {
      const res = await fetch('/api/v1/auth/refresh', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'LedgerlineApp',
        },
        body: JSON.stringify({}),
      });
      if (!res.ok) {
        inMemoryAccessToken = null;
        return false;
      }
      const json = (await res.json()) as { success: boolean; data?: RefreshResponsePayload };
      if (!json.success || !json.data?.accessToken) {
        inMemoryAccessToken = null;
        return false;
      }
      inMemoryAccessToken = json.data.accessToken;
      onSessionRefreshed?.(json.data);
      return true;
    } catch {
      return false;
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

export async function apiRequest<T = unknown>(
  path: string,
  options?: {
    method?: string;
    body?: unknown;
    headers?: Record<string, string>;
    skipAuthRetry?: boolean;
  }
): Promise<T> {
  const method = options?.method || 'GET';
  const headers: Record<string, string> = {
    'X-Requested-With': 'LedgerlineApp',
    ...(options?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(inMemoryAccessToken ? { Authorization: `Bearer ${inMemoryAccessToken}` } : {}),
    ...(options?.headers || {}),
  };

  const res = await fetch(`/api/v1${path}`, {
    method,
    credentials: 'include',
    headers,
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  if (res.status === 401 && !options?.skipAuthRetry && !path.startsWith('/auth/')) {
    const refreshed = await tryRefreshSession();
    if (refreshed) {
      return apiRequest<T>(path, { ...options, skipAuthRetry: true });
    }
    onUnauthorizedHandler?.();
  }

  let payload: { success?: boolean; data?: T; error?: { code?: string; message?: string; details?: unknown } } | null = null;
  try {
    payload = await res.json();
  } catch {
    throw new ApiError(res.status, 'NETWORK_ERROR', 'Unable to parse server response.');
  }

  if (!res.ok || payload?.success === false) {
    throw new ApiError(
      res.status,
      payload?.error?.code || 'REQUEST_FAILED',
      payload?.error?.message || `Request failed (${res.status})`,
      payload?.error?.details
    );
  }

  return (payload?.data !== undefined ? payload.data : (payload as unknown)) as T;
}

export async function downloadCsvReport(kind: string, range: string): Promise<void> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'LedgerlineApp',
    ...(inMemoryAccessToken ? { Authorization: `Bearer ${inMemoryAccessToken}` } : {}),
  };
  const res = await fetch(`/api/v1/reports/${kind}?format=csv&range=${encodeURIComponent(range)}`, {
    method: 'GET',
    credentials: 'include',
    headers,
  });
  if (!res.ok) {
    throw new ApiError(res.status, 'EXPORT_FAILED', 'Failed to export CSV report.');
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `smart-retail-${kind}-${range}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function subscribeRealtimeEvents(
  onEvent: (event: { type: string; entityId?: string; timestamp?: string }) => void,
  onStatusChange?: (connected: boolean) => void
): () => void {
  let closed = false;
  let controller: AbortController | null = null;
  let retryTimer: number | null = null;

  const connect = async () => {
    if (closed || !inMemoryAccessToken) return;
    controller = new AbortController();
    try {
      const res = await fetch('/api/v1/events', {
        method: 'GET',
        credentials: 'include',
        headers: {
          Authorization: `Bearer ${inMemoryAccessToken}`,
          Accept: 'text/event-stream',
        },
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        onStatusChange?.(false);
        if (!closed) retryTimer = window.setTimeout(connect, 5000);
        return;
      }
      onStatusChange?.(true);
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (!closed) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const chunks = buffer.split('\n\n');
        buffer = chunks.pop() || '';
        for (const chunk of chunks) {
          const dataLine = chunk
            .split('\n')
            .find((line) => line.startsWith('data:'));
          if (!dataLine) continue;
          try {
            const parsed = JSON.parse(dataLine.slice(5).trim()) as {
              type: string;
              entityId?: string;
              timestamp?: string;
            };
            if (parsed.type !== 'connected') {
              onEvent(parsed);
            }
          } catch {
            // ignore keepalive / malformed chunk
          }
        }
      }
    } catch {
      onStatusChange?.(false);
    }
    if (!closed) {
      onStatusChange?.(false);
      retryTimer = window.setTimeout(connect, 4000);
    }
  };

  void connect();

  return () => {
    closed = true;
    if (retryTimer !== null) window.clearTimeout(retryTimer);
    controller?.abort();
  };
}

export {
  formatCompactMoney,
  formatDate,
  formatDateTime,
  formatMoney,
  formatNumber,
} from '../../shared/localization.ts';

export function humanizeLabel(value: string): string {
  return value
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function statusColorClass(status: string): string {
  switch (status) {
    case 'delivered':
    case 'refunded':
    case 'fulfilled':
    case 'packed':
    case 'stock_received':
    case 'return_restocking':
      return 'text-emerald-700 dark:text-emerald-400';
    case 'pending_confirmation':
    case 'draft':
    case 'requested':
    case 'picking':
    case 'ready_for_dispatch':
    case 'ready_to_pack':
    case 'pending_pick':
    case 'stock_reservation':
      return 'text-amber-700 dark:text-amber-400';
    case 'cancelled':
    case 'rejected':
    case 'delivery_failed':
    case 'damaged_goods':
    case 'expired':
      return 'text-red-700 dark:text-red-400';
    case 'confirmed':
    case 'dispatched':
    case 'out_for_delivery':
    case 'approved':
    case 'received':
    case 'active':
      return 'text-indigo-700 dark:text-indigo-400';
    default:
      return 'text-ink-secondary';
  }
}

export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (file.size > 2 * 1024 * 1024) {
      reject(new Error('Image file must be 2 MB or smaller.'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Failed to read selected file.'));
    reader.readAsDataURL(file);
  });
}

export function makeIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `idem_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}
