import type { Response } from 'express';

export interface RealtimeEvent {
  type:
    | 'order:created'
    | 'order:updated'
    | 'inventory:updated'
    | 'task:updated'
    | 'delivery:updated'
    | 'return:updated'
    | 'refund:created'
    | 'notification:created'
    | 'customer:updated'
    | 'product:updated'
    | 'connected';
  shopId: string;
  entityId?: string;
  summary?: string;
  timestamp: string;
}

interface ClientConnection {
  id: string;
  shopId: string;
  userId: string;
  res: Response;
}

const clients = new Map<string, ClientConnection>();

export function registerSseClient(conn: ClientConnection): void {
  clients.set(conn.id, conn);
}

export function removeSseClient(id: string): void {
  clients.delete(id);
}

export function broadcastShopEvent(event: Omit<RealtimeEvent, 'timestamp'>): void {
  const payload: RealtimeEvent = {
    ...event,
    timestamp: new Date().toISOString(),
  };
  const data = `event: ${event.type}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const [id, client] of clients.entries()) {
    if (client.shopId !== event.shopId) continue;
    try {
      client.res.write(data);
    } catch {
      clients.delete(id);
    }
  }
}
