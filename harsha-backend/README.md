# VyaparMitra Backend

Express + MongoDB REST API intended to serve the supplied Next.js retail dashboard.

## Requirements
- Node.js 20+
- MongoDB Community locally or a MongoDB Atlas cluster
- npm

## Setup
```bash
cd backend
npm install
cp .env.example .env
```
Set `MONGODB_URI`, `JWT_ACCESS_SECRET`, and `JWT_REFRESH_SECRET` in `.env`. Use different random secrets (32+ characters) for both token secrets. Never commit `.env`.

Start:
```bash
npm run dev
```
Check `GET http://localhost:5000/health`.

## API base
`http://localhost:5000/api/v1`

### Authentication
- `POST /auth/register` `{name,email,password,shopName?}`
- `POST /auth/login` `{email,password}`
- `POST /auth/refresh` `{refreshToken}`
- `POST /auth/logout` (Bearer token)
- `GET /auth/me` (Bearer token)
- `PATCH /auth/change-password` (Bearer token) `{currentPassword,newPassword}`

Register/login return `{success,data:{user,accessToken,refreshToken}}`. Send `Authorization: Bearer <accessToken>` for protected routes. Store refresh tokens securely; this starter returns them in JSON for native-client compatibility.

### Products and inventory
- `GET /products?page=1&limit=20&search=&category=`
- `GET /products/:id`
- `POST /products` `{name,sku,category?,price,costPrice?,stock?,lowStockThreshold?}`
- `PATCH /products/:id`
- `DELETE /products/:id` (owner archive)
- `POST /products/:id/adjust-stock` `{quantity,reason}`
- `GET /products/inventory/low-stock`

### Customers
- `GET /customers?page=1&limit=20&search=`
- `POST /customers` `{name,phone?,email?,address?,notes?}`
- `GET /customers/:id`, `PATCH /customers/:id`, `DELETE /customers/:id`

### Orders and payments
- `GET /orders?page=1&limit=20&status=`
- `POST /orders` `{customerId?,customerName?,items:[{productId,quantity}],tax?,discount?,notes?}`
- `GET /orders/:id`
- `PATCH /orders/:id` (pending order notes)
- `PATCH /orders/:id/status` `{status}`
- `POST /orders/:id/payments` `{method,amount,reference?}`; optional `Idempotency-Key` header
- `POST /orders/:id/returns` `{reason,items:[{productId,quantity}]}`

### Dashboard and reports
- `GET /analytics/dashboard`
- `GET /analytics/sales?period=daily|weekly|monthly`
- `GET /reports/reports?period=daily|weekly|monthly` (also available as `/analytics/reports`)

### Repeat orders
- `GET /repeat-orders`
- `POST /repeat-orders` `{customerId?,customerName?,items:[{productId,quantity}],cadence:"weekly"|"monthly"|"none",enabled:false}`
- `POST /repeat-orders/:id/create-order`

## Frontend integration
In the Next.js app, set:
```env
NEXT_PUBLIC_API_URL=http://localhost:5000/api/v1
```
Use the access token in the Authorization header. Frontend pages in the supplied archive currently contain demo/sample data and are not automatically wired to these endpoints. See `INTEGRATION.md` in the project root for the initial endpoint mapping.

## Important scope and production notes
This is a runnable backend starter with working CRUD/API flows, not a certified production deployment. It includes basic auth, role checks, tenant scoping, validation, inventory guards, pagination, and error handling. Before production:
- add automated integration tests against a disposable MongoDB database;
- implement database transactions or a robust reservation ledger for concurrent order operations (requires a replica set for Mongo transactions);
- implement password-reset email delivery, session listing/revocation, external notifications, durable scheduled jobs, invoice PDFs/credit notes, and full refund/payment reconciliation;
- strengthen order/return lifecycle policy and add regression tests;
- configure trusted production CORS origins, secret rotation, backups, monitoring and audit retention;
- review authorization rules with the team.
The report's legacy backend audit describes a different pre-existing Express/TypeScript backend; this package is a new JavaScript backend aligned with the team's prescribed stack.
