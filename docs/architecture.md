# VyaparMitra - Retail Order Management System

## Live Architecture (Active Runtime)
This workspace runs a unified full-stack VyaparMitra retail order management system served on port `3000`:

- **Web Client (`src/`)**: React 19 + TypeScript + Tailwind CSS v4 (responsive desktop collapsible sidebar + mobile bottom navigation bar).
- **Backend API (`server/`, `server.ts`)**: Node.js + Express + TypeScript exposing versioned REST endpoints at `/api/v1/*`, OpenAPI 3.0 spec at `/api/v1/openapi.json`, and authenticated real-time Server-Sent Events at `/api/v1/events`.
- **Database (`server/db.ts`)**: Atomic write-ahead transactional store persisted to `data/oms_db.json` with serialized transaction locking and automatic rollback on failure. Collections mirror the target MongoDB schema (`shops`, `users`, `refreshTokens`, `products`, `skuVariants`, `customers`, `orders`, `orderItems`, `stockMovements`, `stockReservations`, `pickPackTasks`, `deliveries`, `returns`, `refunds`, `notifications`, `auditLogs`, `idempotencyRecords`, `repeatOrderTemplates`).

## Security Safeguards
- Short-lived JWT access tokens held strictly in JS memory.
- Rotating refresh tokens stored as SHA-256 hashes server-side with family-wide revocation on reuse detection.
- Passwords hashed with `bcryptjs`.
- CSRF protection via `Origin` / `X-Requested-With` checks on cookie-authenticated routes.
- Strict server-side RBAC (`owner`, `sales`, `dispatch`) and `shopId` isolation on every endpoint.
- Upload validation checking MIME type, 2 MB cap, magic bytes, and `path.resolve` confinement.
- CSV export formula-injection escaping.

## Environment Constraints & External Target Stack Notes
The current sandbox container does **not** include:
- A running MongoDB (`mongod`) service (configure `MONGO_URI` in `.env` when migrating the persistence layer to MongoDB Atlas / Mongoose).
- Flutter SDK, Dart toolchain, Android SDK, or Java JDK (cannot compile Android APKs or signed AABs inside this container).
- Multi-port deployment (port `3000` serves the React/Vite SPA and Express API together).

## Automated Verification
Run backend acceptance tests covering auth, RBAC, shop isolation, duplicate SKU validation, negative stock prevention, concurrent reservation race protection, idempotency keys, picking/packing dispatch gates, verified sellable return restocking, and duplicate refund prevention:

```bash
npm test
```
