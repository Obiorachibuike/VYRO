/**
 * Well-known public Solana identifiers.
 *
 * These are protocol constants and public token/program addresses — they carry
 * no authority and are safe to publish. They live in one module so the codebase
 * has exactly one place to update if a constant ever changes, and so each value
 * appears once in source rather than being copy-pasted across tests.
 *
 * The Mainnet genesis hash is deliberately not here: it is the network identity
 * anchor and lives in `solana/network.ts`.
 */

/** Native SOL mint address used by the swap and quote APIs. */
export const NATIVE_SOL_MINT = 'So11111111111111111111111111111111111111112';

/** USDC on Mainnet — the conventional quote asset in tests and defaults. */
export const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

/** SPL Token program. */
export const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';

/** Token-2022 (Token Extensions) program. */
export const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';

/** Metaplex Token Metadata program — where mint metadata PDAs live. */
export const METAPLEX_METADATA_PROGRAM = 'metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s';

/** Compute Budget program, used by swap builders and in transaction fixtures. */
export const COMPUTE_BUDGET_PROGRAM = 'ComputeBudget111111111111111111111111111111';

/**
 * A recoverable, publicly known Mainnet address used only as a test fixture for
 * "some wallet that is not the signer". It holds no authority in these tests.
 */
export const TEST_WALLET_ADDRESS = '4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T';

/** Syntactically valid, fixed blockhash fixture for transaction-building tests. */
export const TEST_BLOCKHASH = 'EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N';
