# VYRO

VYRO is a Solana **Mainnet Beta** trading workspace: wallet-verified portfolio and token
intelligence, plus a trading pipeline that is implemented, tested, and deliberately
**release-gated**. There is no devnet or testnet configuration and no cluster switch.

> **Status:** the backend and terminal are implemented and tested. Trading is **disabled
> by default** in every deployment because security review, production monitoring and
> explicit release approval have not been recorded. No Mainnet transaction has been
> broadcast by this codebase in any environment we operate. Do not use it to manage
> real funds.

## What exists

| Area | State |
| --- | --- |
| Mainnet-only RPC identity (genesis hash verified before every sensitive call) | implemented, tested |
| PostgreSQL persistence: 22 tables, migrations, FKs, uniques, exact numeric amounts | implemented, tested against real PostgreSQL |
| Wallet-signature authentication (single-use challenge → ed25519 verify → hashed-token session) | implemented, tested (unit + DB integration) |
| SOL / SPL / Token-2022 balances with lamport-exact amounts and honest valuation status | implemented, tested |
| Market data via provider abstraction (DEX Screener primary, Jupiter fallback) with freshness | implemented, tested |
| Token risk engine (evidence-first, explicit limitations, never labels a token “safe”) | implemented, tested |
| Jupiter swap lifecycle: quote → validate → construct → simulate → sign → submit → confirm → reconcile | implemented, tested (unit + DB integration); **broadcast disabled by release gate** |
| Trading terminal UI (15 routes, Wallet Standard, real loading/empty/error states) | implemented, builds clean |
| Limit orders, sniper, copy trading, launchpad, pools, staking | **not implemented** — pages show their acceptance criteria, not simulated UI |
| Automated execution workers / scheduled reconciliation | not implemented |

Nothing in this repository is deployed, audited, or approved for production use.

## Architecture

- `apps/web` — Next.js 16 (App Router). Dark trading terminal; every request goes to a
  relative `/api` path that the Next server rewrites to `API_INTERNAL_URL`. No backend
  URL or secret is exposed to the browser bundle.
- `apps/api` — Fastify 5. Features are split by domain: `auth`, `wallet`, `market`,
  `risk`, `trading`, `portfolio`, `automation`, `release`, `observability`.
- PostgreSQL is the system of record. Redis is used for caching, rate limiting and
  idempotency reservations. Both are required for trading readiness.

Read [docs/deployment.md](docs/deployment.md) for environment variables, migration
procedure and rollback. Read [docs/mainnet-migration.md](docs/mainnet-migration.md) for
the migration record and [docs/audit-baseline.md](docs/audit-baseline.md) for the audit.

## Safety properties the code enforces

1. **Mainnet only.** `SOLANA_RPC_URL` is checked against the Mainnet genesis hash before
   any balance, token, simulation or submission call. A mismatch fails closed.
2. **Connecting a wallet is not authentication.** Sessions require a signed challenge;
   only a SHA-256 hash of the session token is stored, and revocation deletes the row.
3. **Exact amounts.** Token quantities are integers (`bigint` / `numeric(78,0)`) end to
   end. There is no float arithmetic on financial quantities.
4. **No blind retries.** A send is idempotency-guarded; an ambiguous send is recorded as
   ambiguous and must be reconciled. Confirmation requires a definitive cluster report;
   `submitted` is never displayed as success.
5. **Simulation before broadcast.** A failing simulation terminalises the intent and
   nothing is sent.
6. **No fabricated data.** Unpriced tokens are reported as unpriced, unavailable
   providers produce an error with a reference ID, and risk scores never claim safety.
7. **Independent release gates.** A capability needs both its environment flag and a
   complete release manifest entry (implemented, tests, security review, failure
   handling, monitoring, approval). A flag alone cannot open a gate.

## Local development

Requires Node 22. PostgreSQL 16+ and Redis 7+ for the DB integration tests.

```bash
npm ci
cp .env.example .env          # then fill in DATABASE_URL / REDIS_URL / AUTH_SESSION_SECRET
npm run db:migrate --workspace @vyro/api
npm run dev:api               # terminal 1
npm run dev                   # terminal 2
```

Checks:

```bash
npm run lint
npm run typecheck
npm test                      # unit tests; DB integration tests skip unless enabled
RUN_DB_INTEGRATION=1 DATABASE_URL=postgresql://… npm test   # + real PostgreSQL integration
npm run build
npm audit --audit-level=high
```

Tests use mocked RPC and market responses in isolated specs, clearly labelled as such.
They verify control flow and safety invariants. **They are not evidence of live Mainnet
execution**, and no test broadcasts a transaction.

## Release boundaries

All trading, limit-order, sniper, copy-trading, launchpad, AMM and staking flags are
disabled and fail closed. `GET /v1/capabilities` reports, per capability, exactly which
release requirements are outstanding. Wallet signing exists only for (a) authentication
messages and (b) a prepared swap the user explicitly reviews — and step (b) cannot reach
the network while the trading gate is closed.
