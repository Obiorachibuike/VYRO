# VYRO

Solana trading ecosystem under development. This repository currently contains an **early foundation**, not a functional DEX. Read-only wallet connection and SOL balance lookup support explicit Devnet or Mainnet configuration. Authentication, live market data, swaps, automation, portfolio accounting, and smart contracts are not implemented. Mainnet connectivity is not yet verified or deployed. Do not use real funds.

## Architecture

- `apps/web`: Next.js App Router/TypeScript overview with Wallet Standard read-only connection; no sample market data or simulated trades. `/api/*` is reserved for a server-side proxy to the API.
- `apps/api`: Fastify/TypeScript service with explicit cluster configuration, health and feature-status endpoints, read-only finalized SOL balance lookup and transaction signature status lookup, rate limiting, security headers and structured errors. `/health` indicates process availability only. `/ready` checks PostgreSQL and Redis connectivity and reports 503 when either is unconfigured or unreachable; it does not check RPC, migrations, or trading readiness.
- npm workspaces, CI, API injection tests and local Docker Compose for PostgreSQL and Redis. The API currently uses `pg` and `ioredis` only to check service readiness, not to persist application data. Blockchain is intended to be the source of truth; no financial state is stored yet.

## Local development

Requires Node.js 22 and npm. Run `npm ci`, then in separate terminals:

```sh
npm run dev:api
npm run dev
```

To run PostgreSQL and Redis locally, install Docker and run `docker compose up -d`. Copy `.env.example` to `.env`, then export those variables in the shell running the API (for example `set -a; . ./.env; set +a`); Node does not load this file automatically. These credentials are for isolated local development only. Without the variables the API remains usable but `/ready` returns `not_configured`. For live service integration tests, use the same exported variables and run `RUN_SERVICE_INTEGRATION=1 npm test`. The normal test suite skips that test unless explicitly enabled. Stop the services with `docker compose down`; add `-v` only if you intend to permanently delete local database data.

Open http://localhost:3000. API defaults to port 4000, binding to `0.0.0.0`; set `HOST` and `PORT` to change it. `SOLANA_CLUSTER` defaults to `devnet` outside production; production must set it explicitly to `devnet` or `mainnet-beta`. Mainnet also requires an HTTPS `SOLANA_RPC_URL` on the API. Set `NEXT_PUBLIC_SOLANA_CLUSTER` to the same value at web build time; the UI rejects balance responses from a different cluster. The default public Devnet RPC is used only if no RPC URL is configured. Set `API_INTERNAL_URL` for the Next server if the API is not at `http://127.0.0.1:4000`. This is a server-side address, never a browser endpoint. The UI currently displays planned feature status statically; it does not report API or provider health. Wallet connection is not authentication. Balance reads require the API to be running and able to reach the configured Solana RPC; the API verifies its genesis hash and returns finalized lamports and slot as exact decimal strings. The Vercel web-only deployment does not include the API, so balance reads are unavailable there until a separately hosted API is configured via `API_INTERNAL_URL`. Wallet addresses are sent to the API and RPC provider, and may appear in server access logs. Public RPC availability and rate limits are not guaranteed.

Run `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, and `npm audit`. Tests cover configuration, dependency readiness and mocked API balance success and failure cases; CI also runs a PostgreSQL/Redis service integration test. They do not cover real RPC connectivity, wallet extensions, end-to-end trading or security.

## Roadmap and boundaries

1. Complete infrastructure: add Prisma models and migrations, Redis/BullMQ jobs, deployment configuration, distributed rate limits, operational monitoring and recovery tests. Only connectivity probes and local service configuration are currently implemented.
2. Add replay-protected signed-message authentication and end-to-end wallet tests; expand read-only Devnet RPC connectivity beyond SOL balances.
3. Introduce replaceable market-data adapters and ingestion, with documented credentials and provenance. No static token list will be used as production data.
4. Integrate supported Devnet swap routes only after confirming provider cluster support; track signatures through confirmation and reconciliation. Do not claim external liquidity is VYRO-owned.
5. Build subsequent portfolio, orders, automation, launchpad, AMM, staking and administration phases with independent tests and explicit authorization limits. Native contracts require independent security review before any Mainnet deployment.

Provider keys, database/Redis credentials, RPC configuration, deploy targets and wallet authorization are not supplied. They must be configured and validated when their respective integrations are implemented. No Jupiter, Helius, Birdeye, Cloudinary, Solana program, database persistence, queue, or API deployment integration is claimed in this foundation. Mainnet transactions require future release gates; only read-only balance support is implemented.

## Mainnet migration

Mainnet is the production target; read-only support is implemented but not verified or deployed. The API rejects attempts to enable any of the seven Mainnet feature flags until those features are implemented and reviewed. See [the migration report](docs/mainnet-migration.md) for architecture gaps, credential boundaries and release gates. These flags are denial-only safeguards, not a trading implementation.

The API supports `GET /v1/transactions/:signature` for a read-only, cluster-verified status lookup. `UNKNOWN` does not mean a transaction failed or expired; `PROCESSED` is provisional, and even confirmed observations may be rolled back. Check commitment and reconcile ambiguous signatures before any retry. This endpoint does not submit, track persistently, or authorize transactions. It requires an accessible configured RPC and has not been verified against live RPC in this environment.
