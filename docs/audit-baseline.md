# VYRO baseline audit (pre-implementation)

Date: 2026-12-13. Scope: `main` @ `9410a4f`, open PRs, CI, docs.

## What exists and works

- Monorepo npm workspaces: `apps/web` (Next.js 16 App Router, React 19) and `apps/api` (Fastify 5, TypeScript, Zod 4).
- Mainnet-only configuration: `SOLANA_CLUSTER` is a literal, RPC URLs must be HTTPS, WSS for WebSocket.
- Full genesis-hash verification (see `MAINNET_GENESIS` in `apps/api/src/solana/network.ts`) before every RPC read, with mocks-only unit tests.
- Read-only finalized SOL balance (`/v1/wallets/:address/balance`) and conservative transaction observation (`/v1/transactions/:signature`).
- PostgreSQL/Redis readiness probe (pooled pg + short-lived ioredis, deadline-bounded, no error leakage) and local Compose services.
- Denial-only release flags that throw when anything other than `false`/unset is provided.
- Wallet Standard connect/disconnect in the web app with race-guarded fetches and a relative `/api` proxy rewrite.
- CI runs `npm ci`, lint, typecheck, tests, build and `npm audit --audit-level=high` with Postgres/Redis services.
- Baseline verified locally: 32 tests pass / 1 skipped, lint, typecheck, build and audit all clean.

## Open pull request

- PR #6 `arena/33de9690-vyro` "Add Mainnet token account snapshots": SPL Token + Token-2022 `getTokenAccountsByOwner` reads at finalized commitment, exact raw amounts, per-program slots, unparsed counts, invalid-address rejection, safe error surfaces, tests. **Decision: preserve and integrate it** rather than re-implementing token-account reading.

## Gaps that block a real product

1. **No persistence.** Prisma/BullMQ are named in docs but absent. There is no schema, no migrations, no connection pooling strategy beyond the readiness probe.
2. **No authentication.** Wallet connection is explicitly not authentication; no nonce, no signature verification, no sessions, no authorization.
3. **No market data.** No provider abstraction, no discovery, no prices, no token metadata, no freshness tracking.
4. **No risk analysis.** No mint/freeze authority inspection, holder concentration, extension analysis or Token-2022 awareness.
5. **No trading path.** No Jupiter integration, quotation, simulation, review, submission, confirmation or reconciliation. The release flags are correct to stay closed because nothing exists behind them.
6. **Thin UI.** One marketing page plus a read-only SOL panel. No terminal, navigation, token pages, watchlists, portfolio or transaction history.
7. **No background processing, no caching, no audit log, no rate-limit store**; in-memory rate limiting only.
8. **No deployment automation for the API.** Vercel hosts only the web app; the proxy target `API_INTERNAL_URL` is undocumented in the deployment pipeline.
9. **Observability is thin.** No migration-status awareness, no trading-readiness separation, no redaction policy, no reference-id correlation contract.

## Risk posture

The current code is honest about being non-functional, which is good. The main risk is regression when adding capability: trading must not become reachable merely because endpoints exist. Release gates are therefore kept denial-only and extended so a flag can only open when a machine-checkable release manifest says the capability is complete, tested, security-reviewed, monitored and explicitly approved.

## Implementation order accepted

1. Repository stabilisation: schema/migrations, Redis, structured errors, observability, release-gate manifest, integrate PR #6.
2. Wallet + portfolio: signature authentication, sessions, token metadata, exact-amount portfolio with honest valuation states.
3. Market intelligence: provider abstraction, discovery/search, market snapshots, risk engine.
4. Trading: Jupiter quotes, transaction preparation, review, simulation, wallet-authorised submission, confirmation/reconciliation, history — all behind a closed gate.
5. Advanced capabilities: schema and gated surfaces only, with no execution until individual release gates open.

## Post-merge record (PR #10) — the 404

Merged `979f37d9dc19c26431333785b3b2b327c898ba19` on 2026-12-13T20:31:37Z.

### Cause

The `vyro` web project had `buildCommand` and `installCommand` set to empty strings.
Vercel reads an empty `buildCommand` as "no build step", so it skipped the install and
`next build`, completed in 78 ms, and promoted an empty output to production. The
deployment still reported `READY` and still received the production alias, which is why
the symptom looked like a routing failure.

This was an agent error: an earlier `update_project` call passed `""` intending
"reset to default". Vercel stores the empty string verbatim.

### Fix

- Project settings restored to `rootDirectory: apps/web`,
  `buildCommand: npm run build --workspace @vyro/web`, `installCommand: npm ci`.
- Production deployment `dpl_Cji4vafgB3KFugwEDWD3mg9V3goL` from `979f37d`: READY,
  `PROMOTED`, `lambdaRuntimeStats {"nodejs":2}`, `bundler turbopack`, alias assigned.
- Build log confirms `Running "install" command: npm ci` then `next build`.
- `apps/api` build config pins `lib` explicitly. The API's Vercel build had reported
  `errors.ts(142,44): error TS2339: Property 'cause' does not exist on type 'AppError'`
  which never reproduced locally; `lib` was inferred from `target` and the two toolchains
  disagreed. The assignment now narrows through a typed view as well.
- `docs/deployment-verification.md` records the checks that separate a working deployment
  from a `READY` one.

### Still unverified

- **No HTTP request has been made to either deployment.** This environment has no
  outbound network. `READY`, `PROMOTED`, the function list, the build log and the alias
  assignment are all confirmed through the Vercel API; a 200 response from `/` is not.
  This must be confirmed by a person or a runner with egress.
- Live market-provider data remains unverified for the same reason.
