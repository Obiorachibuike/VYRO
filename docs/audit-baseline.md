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

## Post-merge record (PR #7)

Merged into `main` as `0ed06d8` (2026-12-13). CI on the merge commit: success.

State after merge:

- **Implemented and tested:** Mainnet genesis verification, PostgreSQL persistence
  (22 tables, migrations, exact numeric amounts), wallet-signature auth, portfolio
  with SPL + Token-2022, market provider abstraction, risk engine, and the full swap
  intent lifecycle including server-side simulation, idempotency-guarded submission
  and observation-driven confirmation.
- **Implemented, not approved:** trading. `securityReviewed`, `monitoringAvailable`
  and `productionApproved` remain false, so every trading capability is closed.
- **Not implemented:** limit orders, sniper, copy trading, launchpad, AMM, staking,
  automated workers.
- **Not deployed or verified live:** no outbound Mainnet access was possible from the
  build environment, so nothing here demonstrates a live Mainnet transaction.

Security issue found and fixed during this work: Node 22's WebCrypto intermittently
accepts an all-zero Ed25519 signature against the all-zero public key (the base58
`111…1` address), which would have allowed an unauthenticated session for that
address. `verifyWalletSignature` now rejects degenerate keys and signatures before
the cryptographic call, with a regression test over 60 distinct messages.
