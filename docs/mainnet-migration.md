# Mainnet migration report

## Current state

The checked-in application is not a DEX. `apps/web` is a Next.js overview with a Wallet Standard read-only Devnet connection; `apps/api` is Fastify with a Devnet-only balance lookup via Solana Kit. The balance reader uses the fixed public Devnet RPC, verifies its genesis hash and reads finalized lamports. Cluster selection rejects Mainnet. The web interface hardcodes Devnet and checks the API response before displaying a balance. No Mainnet wallet connection, signing or authentication exists. The Vercel web deployment does not host the API; the proxy needs a separately hosted API.

There is no Prisma schema or migration, persistent application data, BullMQ worker, WebSocket ingestion, token list, market-data provider, swap engine, reconciliation, token launch or AMM contract in this repository. PostgreSQL/Redis readiness checks do not mean persistence or worker processing exists. No Anchor programs, program IDs, deployment scripts or contract audits exist to migrate. There are no production token fixtures or simulated liquidity to remove. Do not infer that VYRO can safely handle real funds.

## Configuration and credentials

`SOLANA_CLUSTER` currently only accepts `devnet`; `DATABASE_URL` and `REDIS_URL` are optional for the existing API readiness checks. They are not verified production credentials. `.env.example` contains local-only values. We have not inspected deployed secret values and cannot establish which production credentials exist.

For the requested target, operators must provision and validate the following **before their corresponding integrations are enabled**: `SOLANA_RPC_URL` (Mainnet RPC), `SOLANA_WS_URL` (Mainnet subscriptions), `DATABASE_URL` (production persistence), `REDIS_URL` (coordination and queues), `HELIUS_API_KEY` (Helius), `BIRDEYE_API_KEY` (Birdeye), and `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` (asset uploads). Jupiter credentials and authentication settings must be named according to the current official integration and chosen design; none is implemented yet. Likewise `JWT_SECRET` and `AUTH_SECRET` are not used by the existing code and must not be added speculatively. A public RPC URL, if later needed, must never contain a private credential. No credential has been requested, invented, or tested by this change.

## Prioritized release sequence

1. Complete infrastructure: Prisma models and non-destructive migrations, database backups and restoration tests, Redis/BullMQ, operational monitoring and protected deployment configuration.
2. Design explicit, validated cluster selection in both API and UI. Verify Mainnet RPC genesis identity, wallet network labels and actual read-only SOL/token account results; add WebSocket and transaction lookup verification. Never silently fall back across clusters. The existing Devnet-only gate stays in place until these checks are built and verified.
3. Implement nonce-based wallet authentication, expiry, atomic replay protection, session security and adversarial tests. Add real market-data provider adapters, provenance, failure handling and tests.
4. Implement and independently review Jupiter Swap API V2 quote, instruction validation, simulation, signing, signature-based reconciliation and confirmation tracking. Run controlled transactions only with explicit authorization and release approval.
5. Implement launchpad/AMM programs and their exact integer mathematics, ownership/signature/PDA/program validation and adversarial tests. Obtain independent audits and remediate high and critical findings before any Mainnet deployment or public deposits.
6. Implement individually authorized automation, spending limits, deduplication, emergency controls, recovery and operational security; implement portfolio, staking and administration. Complete end-to-end, load and recovery tests and verified deployment smoke tests.

## Current release controls

The API rejects startup if any of `MAINNET_TRADING_ENABLED`, `MAINNET_LIMIT_ORDERS_ENABLED`, `MAINNET_SNIPER_ENABLED`, `MAINNET_COPY_TRADING_ENABLED`, `MAINNET_TOKEN_LAUNCH_ENABLED`, `MAINNET_AMM_ENABLED`, or `MAINNET_STAKING_ENABLED` is set to anything other than `false`. Unset means disabled. These are denial-only safeguards, not implemented feature toggles or evidence of approval: no transaction endpoints exist. Future endpoints must enforce their own server-side authorization and persistent emergency controls before release. Mainnet read-only is **not enabled** or verified.

## Security and deployment blockers

No independent contract audit, program deployment, replay-protected authentication, transaction simulation/reconciliation, provider health monitoring, secrets validation, production database backup verification or incident-response controls have been completed. No production Mainnet RPC/WS or provider connectivity has been tested. The API's existing global rate limit is in-memory, not distributed. Do not activate Mainnet, public deposits or automated signing on the basis of this report. No production configuration, data, or deployment is changed by this increment.
