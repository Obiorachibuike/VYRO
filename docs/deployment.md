# Deployment

VYRO runs as two independently deployable services on **Solana Mainnet Beta only**.

| Service | Runtime | Platform | Required |
| --- | --- | --- | --- |
| `apps/web` | Next.js 16 (App Router) | Vercel | yes |
| `apps/api` | Fastify 5 on Node 22 | Any container host (Railway, Fly, ECS, Render) | yes |
| PostgreSQL | managed (16+) | Neon, RDS, Supabase | yes |
| Redis | managed (7+) | Upstash, ElastiCache | required for trading; readiness reports `not_configured` otherwise |

There is no devnet or testnet configuration. `SOLANA_RPC_URL` is validated against
`MAINNET_GENESIS` before any sensitive operation, so pointing it at another cluster
causes a hard failure rather than a silent downgrade.

## 1. Database

Provision PostgreSQL, then apply migrations **explicitly**. Migrations never run at
startup or on request paths.

```bash
DATABASE_URL='postgresql://user:pass@host:5432/vyro' npm run db:migrate --workspace @vyro/api
```

`GET /ready` returns `migrations: "ok"` only when the applied migration count matches
the files in `apps/api/drizzle/`. A pending migration makes the API report `not_ready`
and blocks every trading capability.

## 2. API service

Environment variables (server-side only — none are `NEXT_PUBLIC`):

```bash
NODE_ENV=production
HOST=0.0.0.0
PORT=4000
DATABASE_URL=postgresql://…          # required
REDIS_URL=redis://…                  # required for trading readiness
AUTH_SESSION_SECRET=…                # ≥32 chars, random; rotate to invalidate sessions
SOLANA_RPC_URL=https://…             # a dedicated provider, not the public endpoint
JUPITER_API_URL=https://api.jup.ag/swap/v1
JUPITER_API_KEY=…                    # optional; sent server-side only
CORS_ORIGINS=https://vyro.example    # comma-separated exact origins
LOG_LEVEL=info
```

Start command:

```bash
npm ci --workspace @vyro/api --include-workspace-root
npm run build --workspace @vyro/api
node apps/api/dist/index.js
```

Health and lifecycle:

- `GET /health` — liveness only. It never implies trading readiness.
- `GET /ready` — DB, migrations and Redis. Returns 503 while any dependency is down.
- `GET /v1/trading/readiness` — the trading-specific gate with the reasons it is closed.
- The API handles `SIGTERM`/`SIGINT` by draining Fastify, closing the pool and Redis.
  Set the platform's termination grace period above 15s.

Do not run more than one migration job concurrently.

## 3. Web service

```bash
API_INTERNAL_URL=https://api.vyro.example   # server-side rewrite target
```

`next.config.ts` rewrites `/api/:path*` to `API_INTERNAL_URL`, so the browser only ever
calls same-origin relative paths and no backend URL or secret enters the client bundle.
`AUTH_SESSION_SECRET`, `DATABASE_URL` and `SOLANA_RPC_URL` must **not** be present in the
Vercel project's browser-exposed variables.

## 4. Release gates

Every financial capability is closed by default and requires two independent things:

1. `MAINNET_<CAPABILITY>_ENABLED` set to exactly `"true"` (denial-only flags — any other
   value is a startup configuration error).
2. A complete entry in the release manifest: `implemented`, `testsPassing`,
   `securityReviewed`, `failureHandlingVerified`, `monitoringAvailable`,
   `productionApproved`.

A flag alone cannot open a capability, and a manifest entry alone cannot either.
`GET /v1/capabilities` shows the outstanding requirement names for each capability.

**Current state:** trading is `implemented` and `testsPassing`, but `securityReviewed`,
`monitoringAvailable` and `productionApproved` are deliberately `false`. Trading is
therefore closed in every deployment until those reviews are recorded.

## 5. Rollback

The API is stateless apart from PostgreSQL. To roll back:

1. Deploy the previous API image (no schema is dropped by application code).
2. If a migration must be reverted, write a new forward migration — never hand-edit
   `drizzle/meta`.
3. Unset the capability flag to close trading immediately; this needs no deploy.
