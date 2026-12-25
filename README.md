# EcoCycle — Smart Waste Collection & Recycling Platform

A full-stack platform where **customers** request waste pickups, **admins** approve and assign them, and **operators** schedule, collect, weigh and process the waste. Fees are calculated on the server from actual weights and paid through Stripe. Recycling results feed the admin analytics.

| | |
|---|---|
| Live site (client) | https://ecocycle-client-zeta.vercel.app |
| Live API (server) | https://ecocycle-server.vercel.app |
| Client repository | https://github.com/JamesAnthonyPurification/ecocycle-client |
| Server repository | https://github.com/JamesAnthonyPurification/ecocycle-server |

## Demo credentials

| Role | Email | Password |
|---|---|---|
| Admin | admin@ecocycle.com | EcoAdmin#2026Go |
| Operator | operator@ecocycle.com | EcoOperator#2026Go |
| Customer | customer@ecocycle.com | EcoCustomer#2026Go |

These are created by `npm run seed -- --demo` (see below). Change the admin password in production.

## Tech stack

- **Client:** Next.js (App Router), TypeScript, Tailwind CSS + DaisyUI, Framer Motion, Better Auth (MongoDB adapter + JWT plugin), React Hook Form + Zod, Recharts, react-hot-toast
- **Server:** Node.js, Express 5, Mongoose, jose (JWT/JWKS verification), Zod, Stripe, Cloudinary, Google Gemini (`@google/genai`), helmet, express-rate-limit

## Architecture

```
Browser ──► Next.js (client/)            ──► MongoDB (user, session, account, jwks)
   │          ├─ Better Auth  /api/auth/*  (email+password, Google, issues JWT)
   │          └─ proxy.ts + server role checks (route protection)
   │
   └─ Authorization: Bearer <JWT> ──► Express API (server/) ──► MongoDB (business data)
                                         ├─ verifies JWT against the Next.js JWKS
                                         ├─ reloads user → role + isActive enforced on every call
                                         └─ requireRole + ownership checks per route
```

- Public signup creates **customers only**. The role cannot be sent at signup, and users cannot change it.
- The **admin** account is created by the seed script (secure initial setup). **Operators** are created only by an admin.
- Role redirects after login: Customer → `/dashboard`, Operator → `/operator/dashboard`, Admin → `/admin/dashboard`. Visiting another role's area shows **Access denied**.

### Request lifecycle

`REQUESTED → APPROVED (operator assigned) → SCHEDULED → COLLECTED → AWAITING_PAYMENT → PAID → COMPLETED`
(also `REJECTED`, `CANCELLED`). Payment status (`UNPAID / PENDING / PAID / FAILED / REFUNDED`) is stored separately from request status.

- Customers can cancel only while a request is `REQUESTED`, `APPROVED` or `SCHEDULED`.
- The final fee is computed on the server from actual weight × the category price snapshot. The client never sends a price.
- Stripe Checkout sessions are verified on the server (amount, currency, metadata), and the `PENDING → PAID` change is atomic and idempotent. Unique indexes stop duplicate payments, and a failed or cancelled payment can be retried.
- Recycling records require recyclable + non-recyclable = actual weight. A request becomes `COMPLETED` only after every item is processed.
- Requests with collection or payment records cannot be deleted, and categories that are in use can only be deactivated.

## Local setup

Requirements: Node.js 20+, a MongoDB database (Atlas or local).

```bash
# 1. API
cd server
cp .env.example .env        # fill in values (see below)
npm install
npm run seed -- --demo      # admin + demo operator/customer + categories, areas, centers
npm run dev                 # http://localhost:5000

# 2. Client (new terminal)
cd client
cp .env.example .env.local  # fill in values
npm install
npm run dev                 # http://localhost:3000
```

Run `npm run seed` without `--demo` to create only the admin from `ADMIN_*` and the reference data. It is idempotent, so you can run it again safely.

### Environment variables

| Variable | Where | Notes |
|---|---|---|
| `MONGODB_URI`, `DB_NAME` | both | Must point to the **same** database |
| `BETTER_AUTH_SECRET` | both | Same long random string in both apps |
| `BETTER_AUTH_URL` | client | Public URL of the Next.js app |
| `CLIENT_URL` | server | Same value as `BETTER_AUTH_URL` (used for CORS and the JWKS URL) |
| `NEXT_PUBLIC_API_URL` | client | Public URL of the Express API |
| `GOOGLE_CLIENT_ID/SECRET` | client | Optional. Redirect URI: `<BETTER_AUTH_URL>/api/auth/callback/google` |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `CURRENCY` | server | Test-mode keys; currency defaults to `bdt` |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | server | AI assistant |
| `CLOUDINARY_*` | server | Image uploads (2 MB max; JPEG/PNG/WebP/GIF) |
| `ADMIN_*` | server | Initial admin used by the seed script |

If the Stripe, Gemini or Cloudinary keys are missing, the related endpoints return a clear `503` message instead of crashing.

### Stripe webhook (optional but recommended)

Payments are already verified when the customer returns from Checkout. The webhook is a backup for when the customer closes the tab before returning:

```bash
stripe listen --forward-to localhost:5000/api/payments/webhook
```

Put the printed `whsec_...` value in `STRIPE_WEBHOOK_SECRET`. In production, add an endpoint for `checkout.session.completed` and `checkout.session.expired` at `<API_URL>/api/payments/webhook`.

Test card: `4242 4242 4242 4242`, any future date, any CVC.

## Deployment notes

- **Client (Vercel):** set every client env var, with `BETTER_AUTH_URL` = the Vercel URL.
- **Server (Vercel):** import the server repo as a separate Vercel project. `vercel.json` runs the Express app as a serverless function, and the MongoDB connection is opened on the first request and reused. Set every server env var except `PORT`, with `NODE_ENV=production` and `CLIENT_URL` = the client Vercel URL (no trailing slash).
- The server still runs as a normal Node process locally (`npm run dev`) or on any Node host (`npm start`).
- In MongoDB Atlas, allow network access from both hosts.
- Run the seed once against the production database.

## Main routes

| Area | Pages |
|---|---|
| Public | `/`, `/about`, `/services`, `/waste-categories`, `/assistant`, `/login`, `/register`, `/privacy`, `/terms` |
| Customer | `/dashboard`, `/dashboard/request-pickup`, `/dashboard/requests`, `/dashboard/requests/[id]`, `/dashboard/payments`, `/dashboard/profile`, `/dashboard/notifications` |
| Operator | `/operator/dashboard`, `/operator/requests`, `/operator/requests/[id]`, `/operator/recycling`, `/operator/profile` |
| Admin | `/admin/dashboard`, `/admin/requests`, `/admin/categories`, `/admin/operators`, `/admin/areas`, `/admin/recycling-centers`, `/admin/payments`, `/admin/profile` |
| Errors | `/unauthorized`, `/access-denied`, custom 404 and 500 pages |

## API overview (Express, prefix `/api`)

`public` (categories, areas, impact) · `users/me` · `requests` (customer, operator and admin actions) · `payments` (checkout, verify, cancel, history, webhook) · `categories` · `areas` · `centers` · `operators` · `notifications` · `uploads` · `stats/admin` · `ai/chat` · `health`.
All write endpoints validate input with Zod, and every protected route checks the role and the user's ownership of the record.
