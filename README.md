# Threadyn — Multi-Tenant WhatsApp AI CRM

A production-ready, multi-tenant WhatsApp CRM platform with AI-powered conversations,
call scheduling, automatic follow-ups, and a queue-based architecture built to handle
high message volume.

## Architecture

```
WhatsApp → Webhook (fast, just enqueues) → Redis Queue → Worker (processes: AI reply, DB, send)
                                                              ↓
                                                        PostgreSQL (multi-tenant)
Dashboard (React-free vanilla JS) → REST API → PostgreSQL
```

Two processes run this system:
- **`server.js`** — handles the dashboard, API, and webhook (fast, just enqueues incoming messages)
- **`worker.js`** — processes the message queue (AI replies, WhatsApp sends, DB writes)

Both must be running for the system to work.

## Requirements

- Node.js 18+
- PostgreSQL 14+
- Redis 6+

## Setup

### 1. Install dependencies
```bash
npm install
```

### 2. Set up PostgreSQL
```bash
createuser your_db_user
createdb threadyn_crm -O your_db_user
psql -d threadyn_crm -f schema.sql
```

### 3. Set up Redis
Install and run Redis locally, or use a hosted Redis (Upstash, Redis Cloud — both have free tiers).

### 4. Configure environment
```bash
cp .env.example .env
```
Fill in `DATABASE_URL`, `REDIS_URL`, `JWT_SECRET` (generate with `openssl rand -hex 32`),
`VERIFY_TOKEN` (any random string), and `GEMINI_API_KEY` (platform fallback key,
optional if every tenant supplies their own).

### 5. Start both processes
```bash
npm start        # starts the web server (in one terminal)
npm run worker   # starts the message worker (in another terminal)
```

## Multi-Tenant Model

This is a **shared-infrastructure, isolated-data** multi-tenant system:
- One deployment serves multiple clients (tenants)
- Every client signs up with their own email/password
- Each client's leads, messages, settings, and scheduled calls are isolated by `user_id`
  at the database level — no client can see another client's data
- Each client connects their **own** WhatsApp Business API credentials via the
  Settings tab in the dashboard (no `.env` editing needed per client)
- Incoming WhatsApp messages are routed to the correct tenant using the
  `phone_number_id` Meta sends in the webhook payload

This follows the "Tech Provider" model Meta supports for agencies/ISVs managing
multiple clients' WhatsApp numbers under one app.

## Scaling Notes

- **Queue concurrency**: set `WORKER_CONCURRENCY` in `.env` (default 5). Increase this
  if you have a paid Gemini tier and want to process more messages in parallel.
- **Multiple workers**: you can run `npm run worker` on more than one machine/process;
  BullMQ distributes jobs across all connected workers automatically.
- **Gemini rate limits**: the free tier has low per-minute limits. For serious volume,
  move to a paid tier or have each tenant supply their own key (Settings → Gemini API Key).

## Deploying to a client's own server vs. a new instance

**If the client already has server/hosting:**
Deploy this exact codebase there. They own the server, the database, and the data.
Point their DNS/subdomain at the Node process (behind Nginx/Caddy for HTTPS).

**If the client has no server:**
Spin up a new instance (Render/Railway/DigitalOcean) with its own Postgres + Redis,
under a subdomain like `clientname.yourdomain.com`. This is naturally isolated since
it's a fully separate deployment, in addition to the row-level tenant isolation
already built in.

## Security

- Passwords hashed with bcrypt
- Sessions via JWT (7-day expiry)
- Rate limiting on all `/api` routes and auth endpoints
- Helmet.js security headers
- Meta webhook signature verification (set `META_APP_SECRET`)
- All routes requiring auth are protected by JWT middleware scoped to `req.user.userId`
- Global error handling — a failure in one request cannot crash the server for other tenants
