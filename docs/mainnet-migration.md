# Mainnet release boundaries

VYRO is an early Mainnet-only read-only foundation, not a DEX. It has no authentication, wallet signing, transaction submission, swaps, token discovery, liquidity monitoring, portfolio synchronization, smart contracts or automated trading. Read-only SPL and Token-2022 token-account lookups are implemented but not live-verified; no valuation or transaction execution is provided. A Mainnet RPC is checked against the full genesis hash before each balance or signature-status read. The configured WebSocket URL is not currently used or verified. No live provider, wallet, or production deployment has been verified for this change.

The API rejects any attempt to enable `MAINNET_TRADING_ENABLED`, `MAINNET_LIMIT_ORDERS_ENABLED`, `MAINNET_SNIPER_ENABLED`, `MAINNET_COPY_TRADING_ENABLED`, `MAINNET_TOKEN_LAUNCH_ENABLED`, `MAINNET_AMM_ENABLED`, or `MAINNET_STAKING_ENABLED`. These denial-only controls are not functioning feature flags. Future signing and submission flows must independently verify wallet and transaction network, simulate transactions, reconcile ambiguous signatures, and enforce authorization and spending limits.

Production requires separately configured and verified API hosting, a reliable Mainnet RPC and eventual WSS provider, PostgreSQL and Redis, provider credentials for implemented integrations, security monitoring, backups, and recovery procedures. Do not place provider secrets in browser bundles. No production records have been modified by this change.

Before enabling Mainnet financial operations, implement and test the necessary integrations and transaction flows, complete independent smart contract audits, remediate findings, and obtain explicit production approval. No user funds should be exposed to unverified operations.
