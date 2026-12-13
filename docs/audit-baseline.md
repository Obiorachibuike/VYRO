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

## Post-merge record (PR #9)

Merged `4690bdd4470f2b5de2239f2635d60067647b51f6` on 2026-12-13T10:56:24Z, after all five
checks passed and the PR reported `MERGEABLE` / `CLEAN`.

### Root cause of the production NETWORK_ERROR

Two independent faults, both required for the failure:

1. Vercel project `vyro` had zero environment variables, so `API_INTERNAL_URL` was
   unset and the Next rewrite fell back to `http://127.0.0.1:4000`.
2. No API had ever been deployed, so even a correct URL had no host to resolve to.

### Implemented and verified

- `lib/api-origin.ts` rejects a missing or loopback origin in production. 13 tests.
- Rewrites moved to the `fallback` stage so app routes are not swallowed by the proxy.
- `/status/api` diagnostic endpoint (outside `/api` by design).
- Client classifies transport, timeout, abort, misconfiguration and API envelopes;
  retries reads only.
- `useLive`, `LiveIndicator`, `StaleBanner`; discovery rebuilt on `/v1/markets/discover`.
- `apps/api/src/market/discovery.ts` with 9 tests covering "unknown is not zero".
- API deployed as a Vercel Function at `api/index.ts`; production deployment
  `dpl_FV9FcRARXDf1qr9W7iaP2Gn2Rctz` READY, aliased `vyro-api-rho.vercel.app`.
- Web production deployment `dpl_FTsHifi9tUzxMp9MKTFfbRUekF7v` READY, aliased
  `vyro-theta-taupe.vercel.app`, built with `API_INTERNAL_URL`.
- Test counts: 106 API, 13 web; lint, typecheck and build clean; `npm audit` exit 0.

### Live-unverified (do not present as working)

- **No real market-provider response was ever observed.** This environment has no
  outbound network: `google.com`, `api.dexscreener.com`, `api.jup.vercel.app` and
  `vercel.com` all return HTTP 000. Provider integrations are unit-tested against stubs
  only. Whether the deployed site renders real prices is unconfirmed.
- The deployed API's HTTP responses could not be fetched from here for the same reason.
  Its READY state, alias and build are confirmed through the Vercel API; its runtime
  behaviour is not.
- `/ready` is 503 in production: no database is configured. Wallet auth, watchlists and
  swap intents are therefore unavailable there.
- Refresh is 20s, not the 2-5s price target. Faster needs a stream or a paid tier.
- Token candle charts (1m/5m/15m/1h/4h/1d) are not implemented.

### Not attempted

- Phases 3-6 (wallet/portfolio hardening beyond what already existed, risk-engine
  expansion, trading enablement, and full hardening) remain open.
