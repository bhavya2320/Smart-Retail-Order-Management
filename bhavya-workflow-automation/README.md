# VyaparMitra Smart Retail Order Management

VyaparMitra is a Next.js and Express/MongoDB retail operations application. `frontend/` is the canonical Next.js application; the root `app/` tree is preserved as a duplicate and is not the active application.

## Architecture
- Frontend: Next.js 16, React 19, JavaScript.
- Backend: Node.js, Express, Mongoose.
- Database: MongoDB.
- Authentication: JWT access and refresh tokens with role checks.
- Automation: durable MongoDB workflow/outbox records, stock monitoring, repeat-order processing, and notification queue records.

## Automation architecture
- Order creation checks aggregated available stock and remains pending until confirmation.
- Confirmation atomically reserves stock. Dispatch deducts stock and reservations. Cancellation releases reservations.
- Partial and complete returns use cumulative `returnedItems` and restore stock once per accepted return request.
- Mutation routes support `Idempotency-Key` headers. Keys are scoped to the shop and operation and include a request fingerprint.
- Business mutations publish unique outbox events. Workers claim shop-scoped pending events, retry bounded failures, and dead-letter exhausted events.
- Notifications are persisted separately. `mock` mode is test-only. Production providers may be reached through `NOTIFICATION_WEBHOOK_URL`.
- Stock alerts persist active/resolved state and create notifications only on genuine threshold crossings.
- Repeat-order processing uses an execution key and advances schedules only after successful order creation.

## Setup
1. Install Node.js 20 or newer.
2. Start MongoDB, preferably with a replica set for transaction support.
3. Configure `backend/.env` from `backend/.env.example`.
4. Configure `frontend/.env.local` from `frontend/.env.local.example`.

```bash
cd backend
npm install
npm run dev
```

```bash
cd frontend
npm install
npm run dev
```

The backend health endpoint is `GET http://localhost:5000/health`. The frontend runs on `http://localhost:3000`.

## Testing
```bash
cd backend
npm test
node --check src/server.js
npm audit --omit=dev
```

```bash
cd frontend
npm test
npm run lint
npm run build
npm audit --omit=dev
```

## Deployment
- Create secrets outside source control.
- Use HTTPS and set exact frontend origins in `FRONTEND_ORIGIN`.
- Use a MongoDB replica set for transaction support.
- Run notifications and workflow processing through persistent workers.
- Use real provider credentials for production notifications.
- Configure database backups and secret rotation.

See [INTEGRATION.md](INTEGRATION.md) and [backend/README.md](backend/README.md) for API and automation details.
