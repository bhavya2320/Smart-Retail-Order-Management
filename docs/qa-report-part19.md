# PART 19 - Deep Testing & Quality Assurance Report

**Project:** Ledgerline - Smart Retail Order Management System (`TEAM-21998` | `CM-PROJ-002`)
**Date:** 2026-12-22
**Executed By:** Automated QA & Security Verification Suite

---

## 1. Environment & Build Status

| Component | Status | Evidence / Notes |
| --- | --- | --- |
| Node.js / npm / Bun | **PASS** | `node v22.24.0`, `npm 10.9.9`, `bun 1.4.5` |
| Web Build (`vite build` + `tsc --noEmit`) | **PASS** | `compile_applet` & `lint_applet` both succeeded with 0 errors |
| Backend API (Express + TypeScript) | **PASS** | Served on port `3000` (`/api/v1/health` → `200 OK`) |
| Persistence Layer | **PASS** (deviation noted) | Atomic, mutex-locked disk-persisted JSON ledger (`data/oms_db.json`, 1.6 MB). **`mongod`/`mongosh` not installed** in this container. |
| Flutter / Dart / Android SDK | **BLOCKED** | `flutter`, `dart`, `java`, and `adb` are not installed in this container. Native Android APK build and device/emulator UI tests could not be executed. |
| Headless Browser (Playwright/Chromium/Firefox) | **BLOCKED** | No Chromium/Chrome/Firefox binary present in container PATH; multi-browser responsive rendering was audited statically in source code rather than via automated browser screenshots. |

---

## 2. Automated Test Suite Execution Summary

Command executed: `npx tsx --test server/tests/oms.test.ts server/tests/qa-deep.test.ts && npm run db:verify`

- **Total Test Suites:** 7 passed, 0 failed
- **Total Automated Tests:** **16 passed, 0 failed** (`5,182 ms` total duration)
- **Live DB Integrity Checks:** **13/13 PASS (0 issues)**

### Acceptance & Deep QA Results

| Test ID | Module | Description | Expected | Actual | Status | Bug Ref |
| --- | --- | --- | --- | --- | --- | --- |
| QA-AUTH-01 | Auth | Missing/invalid email, weak/empty password, duplicate email registration | `400` / `409 EMAIL_EXISTS` | Exact match | **PASS** | - |
| QA-AUTH-02 | Auth | Wrong password, nonexistent user, missing/expired/forged/`alg:none` JWT | `401` on all invalid tokens | Exact match | **PASS** | - |
| QA-AUTH-03 | Auth | Refresh token rotation, reuse detection revoking token family, logout revocation | `401 TOKEN_REUSED`; rotated cookie also returns `401` | Originally returned `200` on rotated cookie after reuse; **fixed & verified `401`** | **PASS** | **BUG-012** |
| QA-USR-01 | Users/RBAC | Create/deactivate staff, reject duplicate email & invalid role, block self-deactivate/demote, strip mass-assigned `role` on `/users/me`, block owner endpoints for sales/dispatch | `201`/`409`/`400`/`403`; role unchanged | Exact match | **PASS** | - |
| QA-ISO-01 | Multi-shop | Shop B cannot read/modify Shop A products, customers, orders, users | `404` / empty lists | Exact match | **PASS** | - |
| QA-CAT-01 | Catalog | Category tree (`>=7` categories, `>=5` subcategories each), create/update product incl. `subcategory` & `attributes`, duplicate SKU, invalid `javascript:` image URL, fake PNG magic bytes, >2 MB PNG (`413`), valid PNG + `nosniff`, explicit path traversal rejection | Expected codes & updated fields | Originally `subcategory` ignored on `PATCH` and traversal silently normalized; **fixed & verified** | **PASS** | **BUG-005, BUG-008** |
| QA-CUS-01 | Customers | Phone validation, duplicate normalized phone per shop (incl. `+1` US country-code normalization), same phone allowed across shops, `orderCount` excludes cancelled orders consistently in list & detail | `409 PHONE_EXISTS` in same shop; `201` in Shop B; matching `orderCount` | Originally allowed duplicate phone & mismatched `orderCount`; **fixed & verified** | **PASS** | **BUG-003, BUG-007** |
| QA-ORD-01 | Orders | Single/multi-item, server-verified subtotal/discount/tax/total math, negative qty/discount rejected, sales discount cap enforced, concurrent oversell race (`[201, 409]`), `Idempotency-Key` replay & conflict on changed `deliveryAddressId` | Exact math, no oversell, `409 IDEMPOTENCY_CONFLICT` | Originally ignored `deliveryAddressId` in hash; **fixed & verified** | **PASS** | **BUG-004** |
| QA-FF-01 | Picking/Packing | Partial pick, reject incomplete pick completion, reject pack before pick, block duplicate `confirmPacked`, block picking/packing cancelled orders | `409` on invalid transitions & cancelled orders | Originally allowed duplicate pack & picking cancelled orders; **fixed & verified** | **PASS** | **BUG-002, BUG-011** |
| QA-DLV-01 | Delivery | Enforce state machine (block skipping `dispatched` → `delivered`, block reverting `delivered`), support `delivery_failed` → `out_for_delivery` retry, valid proof upload | `409 INVALID_DELIVERY_TRANSITION` | Originally allowed skipping `dispatched` & reverting `delivered`; **fixed & verified** | **PASS** | **BUG-001** |
| QA-RET-01 | Returns/Refunds | Partial damaged return does NOT restock physical stock; exceed returnable qty rejected (`409 RETURN_QTY_EXCEEDED`); sellable return restores stock; returnable-items endpoint matches remaining qty; duplicate refund blocked (`409 DUPLICATE_REFUND`) | Exact stock & refund ledger | Exact match | **PASS** | - |
| QA-REP-01 | Reports/CSV | Strict validation on `range` enum & custom `from`/`to` dates (`400` on malformed), empty window returns `[]`, formula-injection neutralized in CSV (`'=CMD...`), unknown report `404` | `400`/`200`/`404`, formula-safe CSV | Originally ignored invalid `range` & custom dates; **fixed & verified** | **PASS** | **BUG-006** |
| QA-ADM-01 | Admin/Verify | Unconfirmed `POST /admin/seed-reset` rejected (`400`); owner `GET /admin/verify?scope=all` returns 13/13 `PASS` after all mutations | `400` / `ok: true` (13/13) | Exact match | **PASS** | - |
| QA-SEC-01 | Static Security | `dangerouslySetInnerHTML`/`innerHTML`/`eval`, token in `localStorage`/`sessionStorage`, `window.alert`/`open`, `passwordHash` exposure | None found | **CLEAN** (only theme preference in `localStorage`) | **PASS** | - |

---

## 3. Database Deep Integrity Report (`data/oms_db.json`)

Executed via `npm run db:verify` against seed batch `seed_ledgerline_v2_21998` (`development`):

- **Counts:** 5 Shops · 13 Users · 11 Categories · 46 Subcategories · 298 Products · 879 SKU Variants (32 low-stock, 8 out-of-stock) · 15 Customers · 24 Addresses · 28 Orders · 55 Order Items · 888 Stock Movements · 17 Reservations · 26 Pick/Pack Tasks · 20 Deliveries · 8 Returns · 5 Refunds · 10 Notifications · 24 Audit Logs · 6 Repeat Templates.
- **Checks:** **13/13 PASS (0 issues)** - Shop ownership, SKU→Product, Order→Customer, OrderItem→Order/SKU, StockMovement→SKU, Reservation→Order, Delivery→Order, Return→Eligible Order, Refund→Return uniqueness, No negative/over-reserved stock, No duplicate order numbers per shop, No duplicate SKUs per shop, Full inventory-to-ledger reconciliation.
- **Order Math Verification:** Verified `subtotal = sum(qty × unitPrice)` and `totalAmount = subtotal - discount + tax` across all orders in isolated QA database with 0 mismatches.

---

## 4. Performance & Reliability Benchmarks (Measured)

Measured via `npx tsx server/tests/perf-bench.ts` against isolated temp DBs populated with real records (15 iterations per read endpoint, 5 iterations per transactional write):

| Dataset Tier (Products / Customers / Orders) | DB Size | `GET /dashboard` p50 / p95 | `GET /products?limit=25` p50 / p95 | `GET /customers` p50 / p95 | `GET /orders?limit=50` p50 / p95 | `POST /orders` (confirm) p50 / p95 | RSS / Heap |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 294 / 100 / 100 | 1,743 KB | 4.66 / 51.02 ms | 7.70 / 26.95 ms | 3.17 / 25.91 ms | 2.97 / 21.72 ms | 32.14 / 50.47 ms | 358 / 81 MB |
| 500 / 500 / 500 | 2,817 KB | 3.48 / 31.69 ms | 6.48 / 38.34 ms | 8.10 / 27.81 ms | 2.84 / 18.99 ms | 50.62 / 72.50 ms | 363 / 79 MB |
| 1,000 / 1,000 / 1,000 | 4,373 KB | 3.99 / 35.71 ms | 10.36 / 24.97 ms | 14.70 / 53.03 ms | 2.30 / 3.24 ms | 56.57 / 60.33 ms | 371 / 80 MB |

*(Note: JSON full-file persistence scales linearly with file size during writes - ~57 ms p50 at 1,000/1,000/1,000. Migrating to MongoDB with indexes is recommended before exceeding ~10k orders.)*

---

## 5. Bugs Discovered & Fixed

| Bug ID | Severity | Root Cause | Fix Applied | Regression Test |
| --- | --- | --- | --- | --- |
| **BUG-012** | **CRITICAL** | Refresh token reuse detection threw `HttpError(401)` inside `db.transaction`, triggering automatic rollback and leaving the compromised token family **active**. | Returned `{ error }` from transaction so revocation commits to disk before throwing `401`. | `qa-deep.test.ts` → `rotates refresh tokens, detects token reuse...` |
| **BUG-001** | **CRITICAL** | `PATCH /deliveries/:id` lacked a transition state machine, allowing jumping `ready_for_dispatch → delivered` (skipping physical stock deduction) or reverting `delivered`. | Added strict `allowedTransitions` map rejecting illegal transitions with `409 INVALID_DELIVERY_TRANSITION`. | `qa-deep.test.ts` → `4. Orders... State Machines` |
| **BUG-002** | **HIGH** | `PATCH /packing/:taskId` allowed duplicate `confirmPacked: true` calls, and `PATCH /picking/:taskId` could revert `ready_to_pack` back to `picking`. | Added `409 ALREADY_PACKED` and `409 ALREADY_PICKED` guards. | `qa-deep.test.ts` → `4. Orders... State Machines` |
| **BUG-011** | **HIGH** | Cancelled orders left pick/pack tasks actionable in fulfillment queues. | Filtered cancelled orders from `GET /picking` and `GET /packing`, and rejected mutations with `409 ORDER_CANCELLED`. | `qa-deep.test.ts` → `4. Orders... State Machines` |
| **BUG-006** | **HIGH** | `GET /reports/:kind` silently defaulted invalid ranges to `30d` and ignored custom `from`/`to` dates. | Added `parseReportWindow` enforcing `7d/30d/90d/all` or valid `YYYY-MM-DD` `from`/`to` with `400 INVALID_DATE_RANGE`. | `qa-deep.test.ts` → `5. Reports...` |
| **BUG-003** | **MEDIUM** | Customers allowed duplicate phone numbers within the same shop (including `+1` vs 10-digit formatting). | Added `normalizePhone()` uniqueness check per shop returning `409 PHONE_EXISTS` on `POST`/`PATCH /customers`. | `qa-deep.test.ts` → `enforces customer validation...` |
| **BUG-004** | **MEDIUM** | `POST /orders` idempotency hash omitted `deliveryAddressId` and `notes`. | Included both fields in `payloadHash` so changed addresses trigger `409 IDEMPOTENCY_CONFLICT`. | `qa-deep.test.ts` → `4. Orders... State Machines` |
| **BUG-005** | **MEDIUM** | `PATCH /products/:id` ignored `subcategory` and `attributes`. | Added both fields to `updateProductSchema` and update assignment. | `qa-deep.test.ts` → `validates product creation...` |
| **BUG-007** | **MEDIUM** | `GET /customers/:id` counted cancelled orders in `orderCount`, unlike `GET /customers`. | Aligned detail `orderCount` to active (non-cancelled) orders. | `qa-deep.test.ts` → `enforces customer validation...` |
| **BUG-008** | **MEDIUM** | `resolveSafeUploadPath` silently stripped traversal segments via `path.basename`, and upload IDs used 64-bit randomness. | Explicitly reject `..`, `/`, and `\`; increased filename entropy to 128 bits (`randomBytes(16)`). | `qa-deep.test.ts` → `validates product creation...` |
| **BUG-010** | **LOW** | `POST /inventory/adjust` lacked upper/lower sanity bounds on `quantityDelta`. | Capped `quantityDelta` to `[-1_000_000, 1_000_000]`. | Covered in `catalog.ts` schema |
| **BUG-009** | **LOW** | `server.ts` used deprecated default import of `express-rate-limit`; `POST /change-password` did not clear client refresh cookie. | Switched to named import `{ rateLimit }` and added `clearRefreshCookie` on password change. | Clean startup output |

---

## 6. Remaining Issues & Release Recommendation

- **Remaining Critical / High Bugs in Web + Backend API:** **0**
- **Environment-Blocked Tests (not code defects):**
  - Flutter Android app build, widget tests, and cross-platform Android↔Web live tests (**BLOCKED** - no Flutter/Dart/Android SDK in container).
  - Real MongoDB document inspection (**BLOCKED** - no `mongod` in container).
  - Automated Playwright screenshots across Chrome/Edge/Firefox and 360–1920px viewports (**BLOCKED** - no browser binary in container).
- **Release Recommendation:** **Ready for web & API staging deployment** on the current transactional ledger after this round of security and state-machine fixes. Before production launch with native Android + MongoDB, run the MongoDB repository swap, provision production HTTPS secrets (`JWT_SECRET`, `JWT_REFRESH_SECRET`, `NODE_ENV=production`, `ALLOW_DEMO_LOGIN=false`), and execute the blocked Flutter + Playwright E2E runs.
