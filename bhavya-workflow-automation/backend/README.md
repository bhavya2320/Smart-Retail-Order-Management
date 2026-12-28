# VyaparMitra Backend

## Requirements
- Node.js 20+
- MongoDB
- MongoDB replica set for production transactions

## Environment
Copy `.env.example` to `.env` and configure:
- `MONGODB_URI`
- `JWT_ACCESS_SECRET`
- `JWT_REFRESH_SECRET`
- `ACCESS_TOKEN_TTL`
- `REFRESH_TOKEN_TTL`
- `FRONTEND_ORIGIN`
- `PORT`
- `STOCK_MONITOR_INTERVAL_MS`
- `NOTIFICATION_PROVIDER`
- `NOTIFICATION_EMAIL_FROM`
- `NOTIFICATION_SMS_FROM`
- `NOTIFICATION_WHATSAPP_FROM`
- `NOTIFICATION_MAX_ATTEMPTS`
- `WORKFLOW_MAX_ATTEMPTS`
- `NOTIFICATION_WEBHOOK_URL`
- `NOTIFICATION_WEBHOOK_TOKEN`

Never commit real secrets.

## Start
```bash
npm install
npm run dev
```

## Core APIs
- `POST /api/v1/auth/register`
- `POST /api/v1/auth/login`
- `POST /api/v1/auth/refresh`
- `GET /api/v1/auth/me`
- `GET /api/v1/products`
- `GET /api/v1/products/inventory/low-stock`
- `POST /api/v1/products/:id/adjust-stock`
- `POST /api/v1/orders`
- `PATCH /api/v1/orders/:id/status`
- `POST /api/v1/orders/:id/payments`
- `POST /api/v1/orders/:id/returns`
- `GET /api/v1/analytics/dashboard`
- `GET /api/v1/analytics/sales`
- `GET /api/v1/reports`
- `GET /api/v1/repeat-orders`
- `POST /api/v1/repeat-orders/:id/create-order`

## Automation APIs
- `GET /api/v1/automation/notifications`
- `POST /api/v1/automation/notifications/process`
- `POST /api/v1/automation/workflows/process`
- `POST /api/v1/automation/stock-monitor/run`
- `GET /api/v1/automation/stock-alerts`
- `GET /api/v1/automation/reorder-suggestions`
- `GET /api/v1/automation/workflow-executions`
- `POST /api/v1/automation/repeat-orders/process`

Send `Authorization: Bearer <accessToken>` to protected routes. Mutation requests should use `Idempotency-Key` headers where supported.

## Transaction behavior
Order, payment, return, status, and inventory mutations use Mongoose sessions and attempt a transaction. Standalone MongoDB deployments can fall back to the existing atomic conditional update path, but replica sets are required for full transaction rollback and are recommended for production.
