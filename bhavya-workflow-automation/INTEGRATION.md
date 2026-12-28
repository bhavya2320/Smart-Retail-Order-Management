# Frontend ↔ Backend Integration

The original uploaded Next.js frontend is preserved under `frontend/`. Its current dashboard, low-stock, repeat-order, analytics and reports pages use local sample data. They are not yet connected to a live API.

## Run both applications
1. Start MongoDB.
2. Start backend from `backend/` using `npm install`, create `.env`, then `npm run dev`.
3. Start frontend from `frontend/` using `npm install` then `npm run dev`.
4. Add `NEXT_PUBLIC_API_URL=http://localhost:5000/api/v1` to `frontend/.env.local`.
5. Frontend requests should use JSON and `Authorization: Bearer <accessToken>` for protected endpoints.

## Initial page mapping
| Next.js page | Backend endpoint |
|---|---|
| `/` | `GET /analytics/dashboard` |
| `/low-stock` | `GET /products/inventory/low-stock` |
| `/repeat-orders` | `GET /repeat-orders`, `POST /repeat-orders/:id/create-order` |
| `/sales-analytics` | `GET /analytics/sales?period=weekly` |
| `/reports` | `GET /reports?period=daily` |

## Automation endpoints

| Endpoint | Purpose |
|---|---|
| `GET /automation/notifications` | List persisted notification records |
| `POST /automation/notifications/process` | Process pending and retry notifications |
| `POST /automation/stock-monitor/run` | Run a shop-scoped stock-monitor cycle |
| `GET /automation/stock-alerts` | List persisted stock alerts |
| `GET /automation/workflow-executions` | Inspect durable workflow execution records |
| `POST /automation/repeat-orders/process` | Process due repeat-order templates |
| `POST /automation/workflows/process` | Claim and process durable outbox events |
| `GET /automation/reorder-suggestions` | Return rule-based reorder quantities |
| `GET /automation/inventory-ledger` | Inspect durable inventory changes |

Order status changes remain the responsibility of `PATCH /orders/:id/status`. The API enforces lifecycle transitions, aggregated stock reservations, duplicate workflow execution keys, status events, and notifications.

## Canonical response shape
Success: `{ "success": true, "data": ... }`
List response additionally includes: `"pagination": { "page": 1, "limit": 20, "total": 0, "pages": 0 }`
Error: `{ "success": false, "message": "..." }`

Do not assume a field name without checking the endpoint contract. The API uses `total` for order totals and `stock`/`reserved` for inventory quantities. Agree with the frontend team before renaming fields.
