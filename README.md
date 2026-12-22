# VyaparMitra | Smart Retail Order Management

<p align="center">
  <img src="public/brand/vyaparmitra-icon.png" width="96" alt="VyaparMitra logo" />
</p>

<h1 align="center">VyaparMitra</h1>

<p align="center">
  A Smart Retail Order Management App to manage products, inventory, customer orders, stock reservations, packing, delivery tracking, returns and refunds through Android and responsive web applications.
</p>

## Overview

VyaparMitra is an India-first Smart Retail Order Management System designed to simplify retail operations through a unified platform. It provides product management, inventory tracking, customer management, order processing, fulfillment, delivery tracking, returns and refunds.

The project includes a React web application, Express/TypeScript REST API and Android application.

It ships with five interconnected demo stores (Urban Essentials, Fresh Basket, Tech Square, Style Avenue and Home Harmony) so every workflow can be explored immediately in development.

Key capabilities:

- Product catalog with categories, subcategories, SKU variants and per-shop isolation.
- Atomic stock reservations, releases, adjustments and a complete stock movement ledger.
- Customer registry with multiple delivery addresses and PIN-code assisted Indian addresses.
- Order lifecycle: draft, confirmation, picking, packing, dispatch, delivery, cancellation and returns.
- Returns, owner review, condition-based restocking and refunds without duplicates.
- Dashboards, sales/fulfillment/product reports and CSV export.
- Role-based access control for Shop Owner, Sales Staff and Dispatch Staff.
- Android application with mobile UI and API integration.
- Rotating JWT refresh tokens, bcrypt password hashes and security headers.

## Tech stack

- **Web:** React 19, TypeScript, Tailwind CSS v4, Vite, Recharts, Lucide icons.
- **API:** Node.js, Express, Zod validation, JWT, bcrypt, Helmet.
- **Mobile:** Android application.
- **Persistence:** Transactional JSON ledger at `data/oms_db.json` (collection shapes mirror the MongoDB schema; set `OMS_DB_PATH` to relocate it).

## Quick start

```bash
npm install --legacy-peer-deps
npm run dev
```

On first start in development the database is seeded automatically if it is empty.

### Database

Local development uses the JSON ledger at `data/oms_db.json` by default. Set `MONGO_URI` (e.g. `mongodb://127.0.0.1:27017/vyaparmitra`) to run the same app against MongoDB instead; Vercel production uses MongoDB exclusively.

Uploaded images are stored in GridFS when MongoDB is enabled. Migrate an existing JSON ledger (and its uploads) into MongoDB with `npm run db:migrate:mongo`.

### Demo workspaces

The login screen includes a development-only selector. Choose a store and a role account and the seeded email and development password are filled in for you.

| Store | Scenario |
|---|---|
| Urban Essentials | Balanced retail operations |
| Fresh Basket | Inventory pressure |
| Tech Square | Multi-item fulfillment |
| Style Avenue | Returns and refunds |
| Home Harmony | Multiple staff accounts |

Every store has separate Shop Owner, Sales Staff and Dispatch Staff accounts.

## Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Start the web app and API |
| `npm run build` | Production build |
| `npm test` | Run test suites |
| `npm run lint` | TypeScript check |
| `npm run db:seed` | Seed demo data |
| `npm run db:seed:verify` | Verify database integrity |
| `npm run db:seed:reset` | Development-only reset and reseed |

## Project structure

```text
src/            React web client
server/         Express API, routes, seed engine, tests
shared/         Shared types and localization helpers
docs/           Architecture and QA reports
data/           Runtime database and uploads
```

## Documentation

- [Architecture](docs/architecture.md)
- [Part 21 quality report](docs/qa-report-part21.md)
- [Part 19 QA report](docs/qa-report-part19.md)
:::