# VYRO

Devnet-first Solana trading ecosystem. This repository currently contains an **early foundation**, not a functional DEX. Wallet connection, authentication, live market data, swaps, automation, portfolio, smart contracts and all Mainnet functionality are not implemented. Do not use real funds.

## Architecture

- `apps/web`: Next.js App Router/TypeScript overview; no sample market data or simulated trades. `/api/*` is reserved for a server-side proxy to the API.
- `apps/api`: Fastify/TypeScript service with Devnet-only configuration, health and feature-status endpoints, rate limiting, security headers and structured errors. `/health` indicates process availability only, not RPC or database health.
- npm workspaces, CI and API injection tests. Blockchain is intended to be the source of truth; no financial state is stored yet.

## Local development

Requires Node.js 22 and npm. Run `npm ci`, then in separate terminals:

```sh
npm run dev:api
npm run dev
```

Open http://localhost:3000. API defaults to port 4000, binding to `0.0.0.0`; set `HOST` and `PORT` to change it. `SOLANA_CLUSTER` defaults to `devnet`; any other value prevents API startup. Set `API_INTERNAL_URL` for the Next server if the API is not at `http://127.0.0.1:4000`. This is a server-side address, never a browser endpoint. The UI currently displays planned feature status statically; it does not report API or provider health.

Run `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, and `npm audit`. Tests currently cover configuration, endpoint responses and errors, not end-to-end trading or security.

## Roadmap and boundaries

1. Complete infrastructure: PostgreSQL/Prisma migrations, Redis/BullMQ, local deployment and integration tests, structured monitoring and environment validation. These are not yet configured.
2. Add wallet-standard connection and replay-protected signed-message authentication, then Devnet RPC connectivity and verified balance reads.
3. Introduce replaceable market-data adapters and ingestion, with documented credentials and provenance. No static token list will be used as production data.
4. Integrate supported Devnet swap routes only after confirming provider cluster support; track signatures through confirmation and reconciliation. Do not claim external liquidity is VYRO-owned.
5. Build subsequent portfolio, orders, automation, launchpad, AMM, staking and administration phases with independent tests and explicit authorization limits. Native contracts require independent security review before any Mainnet deployment.

Provider keys, database/Redis credentials, RPC configuration, deploy targets and wallet authorization are not supplied. They must be configured and validated when their respective integrations are implemented. No Jupiter, Helius, Birdeye, Cloudinary, Solana program, database, queue, or deployment integration is claimed in this foundation. Mainnet requires explicit future release gates and is currently rejected by the API.
