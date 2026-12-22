<p align="center">
  <img src="public/brand/vyaparmitra-icon.png" width="96" alt="VyaparMitra logo" />
</p>

<h1 align="center">VyaparMitra</h1>

<p align="center">
  Smart retail order management for Indian stores: products, inventory, customers, orders,
  pick-pack fulfillment, deliveries, returns and refunds in one workspace.
</p>

## Overview

VyaparMitra is an India-first retail OMS with a React web client and an Express/TypeScript REST API.
It ships with five interconnected demo stores (Urban Essentials, Fresh Basket, Tech Square,
Style Avenue and Home Harmony) so every workflow can be explored immediately in development.

Key capabilities:

- Product catalog with categories, subcategories, SKU variants and per-shop isolation.
- Atomic stock reservations, releases, adjustments and a complete stock movement ledger.
- Customer registry with multiple delivery addresses and PIN-code assisted Indian addresses.
- Order lifecycle: draft, confirmation, picking, packing, dispatch, delivery, cancellation, returns.
- Returns, owner review, condition-based restocking and refunds without duplicates.
- Dashboards, sales/fulfillment/product reports and CSV export.
- Role-based access control for Shop Owner, Sales Staff and Dispatch Staff.
- Rotating JWT refresh tokens, bcrypt password hashes and security headers.

## Tech stack

- **Web:** React 19, TypeScript, Tailwind CSS v4, Vite, Recharts, Lucide icons.
- **API:** Node.js, Express, Zod validation, JWT + rotating refresh cookies, bcrypt, Helmet.
- **Persistence:** transactional JSON ledger at `data/oms_db.json` (collection shapes mirror the
  MongoDB schema; set `OMS_DB_PATH` to relocate it).

## Quick start

```bash
npm install --legacy-peer-deps   # first time only (bun install also works)
npm run dev                     # web app + API on http://localhost:3000
```

On first start in development the database is seeded automatically if it is empty.

### Database

Local development uses the JSON ledger at `data/oms_db.json` by default. Set `MONGO_URI`
(e.g. `mongodb://127.0.0.1:27017/vyaparmitra`) to run the same app against MongoDB instead;
Vercel production uses MongoDB exclusively. Uploaded images are stored in GridFS when MongoDB
is enabled. Migrate an existing JSON ledger (and its uploads) into MongoDB with
`npm run db:migrate:mongo` - it is idempotent and never duplicates the state document or files.

### Demo workspaces

The login screen includes a development-only selector. Choose a store and a role account and
the seeded email and development password are filled in for you; sign-in then goes through the
real login API. Demo credentials are disabled when `NODE_ENV=production`.

| Store | Scenario |
| --- | --- |
| Urban Essentials | Balanced, fully operational retail |
| Fresh Basket | Inventory pressure: low and out-of-stock SKUs |
| Tech Square | Complex, multi-item fulfillment |
| Style Avenue | Returns, cancellations and refunds |
| Home Harmony | Multiple staff accounts and enterprise operations |

Every store has separate Shop Owner, Sales Staff and Dispatch Staff accounts.

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the web app and API |
| `npm run build` | Production build |
| `npm test` | Backend acceptance, deep QA, localization, multi-store and E2E suites |
| `npm run lint` | TypeScript check |
| `npm run db:seed` | Seed demo data (idempotent; skips when already seeded) |
| `npm run db:seed:verify` | Verify database integrity and print counts |
| `npm run db:seed:reset` | Confirmed development-only reset and reseed |

## Project structure

```
src/            React web client (views, components, auth context)
server/         Express API, routes, seed engine, integrity checks, tests
shared/         Shared types and India-first localization helpers
docs/           Architecture and QA reports
data/           Runtime database and uploads (development only)
```

## Documentation

- [Architecture](docs/architecture.md)
- [Part 21 quality report](docs/qa-report-part21.md)
- [Part 19 QA report](docs/qa-report-part19.md)
