# VYRO

VYRO targets **Solana Mainnet Beta exclusively**. This repository is an early foundation, not a functioning DEX. Wallet connection and SOL balance lookup are read-only. Trading, signing, authentication, market data, persistence, automation and smart contracts are not implemented. Do not use the application to manage real funds.


## Architecture and configuration

- `apps/web`: Next.js application with Mainnet Wallet Standard connection. Wallet connection is not authentication. The interface requests its API via a relative `/api` proxy and displays verified RPC connectivity when available.
- `apps/api`: Fastify API with Mainnet-only configuration, read-only finalized SOL balance, SPL and Token-2022 account, and transaction signature status lookups. Each RPC operation verifies the full Mainnet genesis hash before reading. `/health` is process liveness; `/ready` checks PostgreSQL and Redis only; `/v1/network` checks RPC identity and connectivity. No health endpoint implies trading readiness.
- PostgreSQL and Redis readiness probes and local Compose services are present; database persistence, Prisma models, migrations and BullMQ workers are not implemented.

`SOLANA_CLUSTER` defaults to `mainnet-beta` and rejects any other value. `SOLANA_RPC_URL` must be HTTPS and defaults to Solana's public Mainnet RPC; provision a reliable Mainnet provider for production. The URL stays server-side and may contain secrets; do not commit them. `SOLANA_WS_URL`, if set, must use WSS; WebSocket subscriptions and endpoint identity verification are not implemented. Never assume a syntactically valid URL points to Mainnet: HTTP RPC identity is checked by genesis hash before reads. No fallback to another network exists.

The existing Vercel deployment hosts only the web app; it does not host the API. Deploy the API separately and set `API_INTERNAL_URL` on the Next server before expecting the proxy or RPC status to work. No deployment or Mainnet connectivity has been verified as part of this change. Wallet addresses and transaction signatures sent to the API may appear in server logs. Public RPCs may rate-limit or be unavailable.

## Local setup and checks

Requires Node.js 22 and npm. Run `npm ci`; optionally start local services with `docker compose up -d`. Copy `.env.example` to `.env` and export it in the API shell with `set -a; . ./.env; set +a`. The example database credentials are for isolated local use only. Start `npm run dev:api` and `npm run dev` in separate terminals. Do not use real funds. To run the live PostgreSQL/Redis integration test, export their URLs and run `RUN_SERVICE_INTEGRATION=1 npm test`.

Run `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, and `npm audit`. RPC tests use mocked responses; they do not prove live wallet or provider connectivity. `GET /v1/transactions/:signature` reports an observation only: `UNKNOWN` does not mean failure or expiration; processed or confirmed observations may roll back. Reconcile ambiguous signatures before retrying.

## Release boundaries

All Mainnet trading, launchpad, automation, AMM, limit-order and staking flags remain disabled and fail closed. No transaction submission or wallet signing exists, so transaction cluster verification before submission is not yet implemented. No contract has been built, audited or deployed. Independent audits, security review and explicit production approval are mandatory before financial operations are activated. See [release notes](docs/mainnet-migration.md).

`GET /v1/wallets/:address/token-accounts` retrieves finalized account snapshots independently for the SPL Token and Token-2022 programs. Each group includes its own RPC slot, exact raw amounts, and a count of accounts the RPC could not parse. Slots may differ; amounts are not valuations and do not account for transfer restrictions or withheld fees. The UI loads these snapshots on demand, not in real time. RPC and wallet extension behavior has not been verified live in this environment.
