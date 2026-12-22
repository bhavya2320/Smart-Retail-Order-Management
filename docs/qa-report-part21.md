# PART 21 - Application-Wide UI Correction, Inline Workspaces & Demo Data Report

**Project:** VyaparMitra Order Management System
**Date:** 2026-12-22
**Status:** Implemented and verified for web + backend API. Native Android and MongoDB runs are environment-blocked (see §11).

---

## 1. UI Components Changed

| Area | File | Change |
| --- | --- | --- |
| Address form | `src/components/LocalizationControls.tsx` | Added `showRegion` prop to `SmartAddressForm`; region (State / UT) field can now be omitted without discarding the stored value |
| Shop profile | `src/views/ReportsAndAdminViews.tsx` (`SettingsView`) | Passes `showRegion={false}`; State / UT no longer displayed |
| Orders | `src/views/OrdersView.tsx` | Added sort control (newest, oldest, total high→low, low→high); mobile order cards replacing the wide table below 1024px |
| Products | `src/views/ProductsView.tsx` | Mobile product cards and mobile SKU variant cards |
| Customers | `src/views/CustomersView.tsx` | Mobile customer cards |
| Inventory | `src/views/InventoryView.tsx` | Mobile cards for stock levels, movement ledger and reservations |
| Deliveries / Fulfillment | `src/views/FulfillmentView.tsx` | Mobile delivery cards |
| Returns | `src/views/ReturnsView.tsx` | Mobile cards for returns and refunds |
| Dashboard | `src/views/DashboardView.tsx` | Mobile recent-order cards |
| Reports / Team / Admin / API reference | `src/views/ReportsAndAdminViews.tsx` | Mobile cards for report rows, team members, integrity checks, audit activity and endpoint list |

## 2. Drawers Converted Into Inline Workspaces

Every complete workflow is now page-level content inside the normal workspace (verified in the running app):

- Orders: creation workspace and order detail (inline, "Back to orders")
- Products: create/edit workspace and product detail with variant form (inline)
- Customers: register/edit and customer detail (inline)
- Inventory: stock adjustment form (inline section)
- Deliveries: delivery update workspace (inline)
- Returns: return creation and refund form (inline)
- Team: staff creation form (inline)
- Reports, Settings, Admin, Demo Explorer: regular page sections and cards

Drawers/modals that remain are limited to small, focused tasks, as required:

- Repeat-order template picker (`Drawer`, max-w-md)
- Reset-development-data confirmation (`Modal`, requires typed phrase + owner password)
- Mobile navigation slide-over

## 3. Fields Removed

- **State / UT** removed from the shop profile / store address form (Settings).
- **Retained** on customer delivery addresses: `POST/PATCH /customers` validates `state`, and GST place-of-supply (CGST/SGST vs IGST) depends on it. Removing it there would break customer creation and Indian address autofill.
- Existing address records keep their stored state value; saving the shop profile does not clear it. PIN lookup still fills city, district and state.
- No empty placeholder or disabled field is left behind.

## 4. Five Seeded Demo Stores

| Store | Scenario | City | Seeded users (owner/sales/dispatch) | Orders |
| --- | --- | --- | --- | --- |
| Urban Essentials | Balanced retail | Mumbai | 1 / 2 / 1 | 18 |
| Fresh Basket | Inventory & low stock | Bengaluru | 1 / 1 / 1 | 16 |
| Tech Square | Complex fulfillment | Hyderabad | 1 / 1 / 2 | 22 |
| Style Avenue | Returns & refunds | Jaipur | 1 / 1 / 1 | 20 |
| Home Harmony | Multi-user & enterprise ops | New Delhi | 2 / 3 / 3 | 24 |

All five stores use INR, `en-IN`, Asia/Kolkata, Indian GSTINs, Indian phone formats and Indian addresses.

## 5. Seeded User Accounts and Roles

22 accounts across the five stores (all validated by real `POST /auth/login` in tests):

- Urban Essentials: `owner@urbanessentials.demo`, `sales@urbanessentials.demo`, `vikram@urbanessentials.demo`, `dispatch@urbanessentials.demo`
- Fresh Basket: `owner@freshbasket.demo`, `sales@freshbasket.demo`, `dispatch@freshbasket.demo`
- Tech Square: `owner@techsquare.demo`, `sales@techsquare.demo`, `dispatch@techsquare.demo`, `farhan@techsquare.demo`
- Style Avenue: `owner@styleavenue.demo`, `sales@styleavenue.demo`, `dispatch@styleavenue.demo`
- Home Harmony: `owner@homeharmony.demo`, `shreya@homeharmony.demo`, `sales@homeharmony.demo`, `arjun@homeharmony.demo`, `riya@homeharmony.demo`, `dispatch@homeharmony.demo`, `tanvi@homeharmony.demo`, `harsh@homeharmony.demo`

## 6. Demo Login Credentials (Development Only)

- The login screen shows a **Store** and **Role account** selector. Selecting both auto-populates the email and the development password.
- The password is never committed: it comes from `SEED_DEMO_PASSWORD` if set, otherwise it is derived locally from the development JWT secret (`data/.jwt_secrets.json`) as `Dev-<digest>!`.
- `GET /auth/demo-accounts` and quick switching return `403` when `NODE_ENV=production`; no credentials are shown in production.
- Authentication always goes through the real `/auth/login` API (or `/auth/demo-login` for the post-login store switcher), which issues a real JWT + rotating refresh cookie. There is no fake login.

## 7. Data Generated per Module

Verified seed batch `seed_smart_retail_in_v4_21998`:

| Module | Records |
| --- | --- |
| Shops / Users | 5 / 22 |
| Categories / Subcategories | 35 / 175 |
| Products / SKU variants | 875 / 1,862 |
| Low-stock / out-of-stock SKUs | 141 / 39 |
| Customers / Addresses | 75 / 124 |
| Orders / Order items | 100 / 223 |
| Stock movements / Reservations | 1,962 / 79 active |
| Pick-pack tasks / Deliveries | 85 / 62 |
| Returns / Refunds | 28 / 10 |
| Notifications / Audit logs / Repeat templates | 30 / 50 / 28 |

Every store has 15 customers, 7 categories, 5 subcategories per category, 5 products per subcategory, and multiple variants per product with unique SKUs.

## 8. Workflow Conditions Covered

- **Orders:** draft 4, pending confirmation 4, confirmed 12, picking 11, packed 10, dispatched 9, out for delivery 6, delivered 23, returned 14, cancelled 7.
- **Pick/pack:** pending pick 12, picking 11, packed 62.
- **Deliveries:** ready for dispatch 10, dispatched 5, out for delivery 6, delivered 37, delivery failed 4.
- **Returns:** requested 6, approved 5, received 5, rejected 2, refunded 10.
- **Stock:** initial stock, stock received, manual adjustment, damaged write-off, reservations, plus runtime cancellation releases, fulfillment deductions and return restocking (exercised by tests).
- Multi-item orders, percentage and fixed discounts, GST intra-state/inter-state, damaged/non-restockable returns, partial returns, restocked returns, high-value orders, and orders rejected for insufficient stock (tested).

## 9. Database Relationships Verified

`npm run db:seed:verify` → **13/13 checks PASS, 0 issues**:
products→shops, SKUs→products (same shop), orders→customers (same shop), order items→SKUs/orders, stock movements→SKUs, reservations→orders, deliveries→orders, returns→eligible delivered/returned orders, refunds→returns with no duplicates, no negative/over-reserved stock, no duplicate order numbers per shop, no duplicate SKUs per shop, inventory reconciliation with the stock ledger.

## 10. Backend Authorization Test Results

`npm test` → **37 tests, 37 passed, 0 failed** (5 suites):

- Existing acceptance, deep QA and localization suites: all pass.
- Existing Part 21 multi-store suite: 6 pass (5 stores, 15 real logins, cross-store isolation, demo explorer counts, idempotent seeding).
- New `part21-e2e.test.ts`: 8 pass
  - all 5 stores × 3 roles login through `/auth/login` with correct RBAC (`/admin/overview`, `/users`, order creation, picking, return review, refunds)
  - cross-store isolation for every store pair and every role (404 on foreign records)
  - create → reserve → cancel round trip for every store
  - store-scoped dashboard, reports, notifications, audit logs, orders, customers, deliveries, returns, refunds
  - insufficient stock, invalid payload, forged token and missing record rejection
  - concurrent reservation race: exactly one of two orders wins `[201, 409]`
  - full lifecycle product → stock → customer → order → pick → pack → dispatch → deliver → return → refund, with final stock reconciliation and database integrity
  - additional same-role staff accounts receive the same permissions

## 11. Android Test Results

**BLOCKED (environment, not a code defect).** This workspace is web-only: there is no Flutter/Dart/Android client in the repository and no Flutter SDK, Dart, Android SDK or Java JDK installed, so no APK build, widget test or emulator run could be executed. MongoDB is also not available; persistence uses the transactional JSON ledger (`data/oms_db.json`) with the same collection shapes.

## 12. Web Test Results

- TypeScript check (`npm run lint`): **PASS, 0 errors**.
- Headless Chrome UI flows: **10/10 passed** (dev store/role selector populating credentials, real login, inline order creation with 2 units, inline product creation, product detail, inline customer creation, State/UT placement check, inline stock adjustment, inline delivery update, workspace switch to Fresh Basket dispatch with owner-only navigation hidden).

## 13. Responsive Test Results

Executed with headless Chrome at **320, 360, 375, 390, 414, 430, 480, 768, 1024, 1280, 1366, 1440 and 1920px** across Overview, Products, Inventory, Customers, Orders, Fulfillment, Deliveries, Returns, Reports, Team, Settings, Notifications, Demo Explorer, Admin and API Reference, plus the order/product/customer creation workspaces: **234 checks**.

- Page-level horizontal scrolling: **0 cases**
- Unclipped elements outside the viewport: **0 cases**
- Tables wider than the viewport: **0 cases** (list tables become cards below 1024px)

## 14. Cross-Platform Synchronization Test Results

**BLOCKED.** Web↔Android hand-off (create on web, fulfill on Android, and the reverse) could not be executed because no Android client or SDK exists in this environment. Within the web app, real-time synchronization uses authenticated shop-scoped SSE (`/api/v1/events`), and store isolation is covered by the automated tests.

## 15. Bugs Found and Fixed

- **No new functional app bugs were found** in this round. Two harness failures during browser testing were traced to the test script itself (a zero-stock variant being selected and a duplicate SKU on rerun), not the application; the harness was corrected and all flows passed.
- **Development data upgraded:** the on-disk `data/oms_db.json` was a stale v2 seed (15 customers, 28 orders). It was backed up to `data/oms_db.v2.backup.json` and reseeded to the current v4 dataset (75 customers, 100 orders), then re-verified.
- **Environment note:** under plain `npm install` the peer dependency `react-is` (needed by recharts) is not installed, which breaks the dev bundle. The repository's `bun.lock` installs peers automatically; with npm use `npm install --legacy-peer-deps` and ensure `react-is` is present.

## 16. Remaining Issues

- Native Android build and cross-platform tests remain blocked by the missing SDKs (§11, §14).
- MongoDB-specific verification remains blocked; the JSON ledger mirrors the collection schema and passes all integrity checks.
- Customer delivery addresses still show a required State / UT select by design, because GST place-of-supply validation requires it. If it must be hidden there as well, the backend validation and tax fallback need to change first.
- Tables in embedded detail views (e.g. order line items) still scroll horizontally inside their container below 1024px; all primary list tables have card layouts.
