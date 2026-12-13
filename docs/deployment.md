# Deployment

VYRO runs as two independently deployable services on **Solana Mainnet Beta only**.

| Service | Runtime | Platform | Required |
| --- | --- | --- | --- |
| `apps/web` | Next.js 16 (App Router) | Vercel project `vyro`, root directory `apps/web` | yes |
| `apps/api` | Fastify 5 as a Node function | Vercel project `vyro-api`, function `api/index.ts` | yes |
| PostgreSQL | managed (16+) | Neon, RDS, Supabase | required for wallet auth, watchlists and trading history |
| Redis | managed (7+) | Upstash, ElastiCache | optional; market data is cached when present and simply uncached when not |

**Public market data needs no database and no Redis.** The API starts with neither and
serves `/health`, `/v1/markets/*` and `/v1/tokens/*`; `/ready` reports `not_configured`
for the missing dependencies instead of failing the process. Anything that needs
persistence (verified sessions, watchlists, swap intents) is unavailable until
`DATABASE_URL` and `AUTH_SESSION_SECRET` are set together.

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

The API ships as a Vercel Function. `api/index.ts` re-exports the Fastify app through a
buffered `inject` adapter, so a warm container builds the app once and reuses it. Vercel
mounts that function at `/api`, and the adapter strips exactly one `/api` prefix before
routing, so `https://<api-project>.vercel.app/api/health` reaches `GET /health`.

The `vercel.json` in the repository pins the function's memory, duration and the
migration files that must be bundled with it. Do **not** set a `buildCommand` on this
project: Vercel then treats it as a static site and fails for lack of an output
directory. The function is compiled by `vercel build` directly.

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

`CORS_ALLOWED_ORIGINS` is the exact allow-list (comma separated, no wildcards). The
public web origin must be in it whenever the browser talks to the API across origins.

For a long-running container instead, the same app is served by `apps/api/src/index.ts`:

```bash
npm ci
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
API_INTERNAL_URL=https://vyro-api-rho.vercel.app/api   # server-side rewrite target
```

Include the `/api` suffix: the API function is mounted there. `next.config.ts` rewrites
`/api/:path*` to `${API_INTERNAL_URL}/:path*`, so the browser only ever calls same-origin
relative paths and no backend URL or secret enters the client bundle.

`AUTH_SESSION_SECRET`, `DATABASE_URL` and `SOLANA_RPC_URL` must **not** be present in the
Vercel project's browser-exposed variables.

### Why the rewrite can no longer point at localhost

The original incident was exactly this: the project had no `API_INTERNAL_URL`, the
rewrite fell back to `http://127.0.0.1:4000`, nothing listens there in a serverless
container, and every API call surfaced as a generic `NETWORK_ERROR`.

`lib/api-origin.ts` now refuses to use a loopback value in production and refuses to
invent one when the variable is missing. When the origin is unusable the rewrite points
at an unroutable `.invalid` host so the failure is unambiguous, and the client reports
`API_MISCONFIGURED` with the reason instead of a network error.

### Diagnosing a deployment

Open `/status/api` on the web deployment. It returns the resolved upstream host and the
latency of `/health` and `/ready` as probed from the server. It is not under `/api`
because that prefix belongs to the proxy.

| Symptom | Meaning |
| --- | --- |
| `apiProxy: misconfigured` | `API_INTERNAL_URL` is unset or is a loopback address |
| `apiProxy: unreachable` | The value is well-formed but the API did not answer |
| `apiProxy: reachable`, `readiness: not_ready` | The API is up; database or Redis is missing |

The client shows a "Run deployment diagnostics" link on transport failures, which opens
this endpoint.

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
