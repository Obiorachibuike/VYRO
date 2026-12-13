/**
 * Single source of truth for machine-readable error codes.
 *
 * Rules enforced here:
 * - Every code has a stable identifier, an HTTP status, a user-safe message and
 *   recovery guidance. Generic "something went wrong" text is not allowed.
 * - Messages must never embed provider URLs, SQL, stack traces, tokens or wallet
 *   signatures. Operators correlate failures through `referenceId` instead.
 */
export type ErrorDefinition = {
  status: number;
  message: string;
  recovery: string;
  /** Seconds a client should wait before retrying, when retryable. */
  retryAfterSeconds?: number;
};

export const ERROR_CODES: Record<string, ErrorDefinition> = {
  // configuration / environment
  ENVIRONMENT_CONFIGURATION_INVALID: { status: 500, message: 'The API configuration is invalid.', recovery: 'An operator must correct the environment configuration before retrying.' },
  AUTH_SECRET_MISSING: { status: 503, message: 'Authentication is not configured on this deployment.', recovery: 'An operator must configure the session secret. Wallet sign-in is unavailable until then.' },
  DATABASE_CONNECTION_FAILED: { status: 503, message: 'The database is unavailable.', recovery: 'Retry shortly. If the problem persists, contact support with this reference ID.' },
  DATABASE_MIGRATION_MISSING: { status: 503, message: 'The database schema is not up to date.', recovery: 'An operator must apply pending migrations before this feature can be used.' },
  REDIS_CONNECTION_FAILED: { status: 503, message: 'The coordination service is unavailable.', recovery: 'Retry shortly.' },
  SERVICE_NOT_CONFIGURED: { status: 503, message: 'This capability is not configured on the current deployment.', recovery: 'An operator must configure the required provider or storage first.' },
  RATE_LIMITED: { status: 429, message: 'Too many requests.', recovery: 'Wait before retrying.', retryAfterSeconds: 30 },

  // Solana / RPC
  MAINNET_RPC_UNAVAILABLE: { status: 503, message: 'The Mainnet RPC is unavailable or returned an invalid response.', recovery: 'Retry later; no alternative network will be used.' },
  MAINNET_GENESIS_MISMATCH: { status: 502, message: 'The configured RPC endpoint is not Solana Mainnet Beta.', recovery: 'An operator must point VYRO at a verified Mainnet Beta RPC. No operation was performed.' },
  RPC_RESPONSE_STALE: { status: 503, message: 'The RPC returned data older than the accepted freshness window.', recovery: 'Retry; do not treat stale data as current.' },
  SOLANA_RPC_UNAVAILABLE: { status: 503, message: 'Solana RPC is unavailable.', recovery: 'Do not resubmit an ambiguous transaction; retry the lookup later.' },

  // wallets
  WALLET_ADDRESS_INVALID: { status: 400, message: 'The wallet address is invalid.', recovery: 'Provide a valid Solana public address.' },
  WALLET_CONNECTION_REJECTED: { status: 400, message: 'The wallet declined the connection request.', recovery: 'Approve the connection in your wallet and try again.' },
  WALLET_SIGNATURE_REJECTED: { status: 400, message: 'The wallet declined to sign.', recovery: 'Sign the request in your wallet to continue. Nothing was submitted on-chain.' },
  WALLET_AUTHENTICATION_FAILED: { status: 401, message: 'Wallet ownership could not be verified.', recovery: 'Request a new sign-in challenge and sign it with the same wallet.' },
  WALLET_NOT_AUTHENTICATED: { status: 401, message: 'This action requires a verified wallet session.', recovery: 'Connect your wallet and complete sign-in.' },
  WALLET_SESSION_EXPIRED: { status: 401, message: 'Your wallet session has expired.', recovery: 'Sign in again to continue.' },
  SESSION_CREATION_FAILED: { status: 500, message: 'A verified session could not be created.', recovery: 'Retry sign-in. Nothing was changed on-chain.' },

  // auth challenge lifecycle
  AUTH_CHALLENGE_NOT_FOUND: { status: 404, message: 'The sign-in challenge does not exist or was already used.', recovery: 'Request a new challenge.' },
  AUTH_CHALLENGE_EXPIRED: { status: 410, message: 'The sign-in challenge has expired.', recovery: 'Request a new challenge.' },
  AUTH_CHALLENGE_WALLET_MISMATCH: { status: 400, message: 'The signing wallet does not match the challenge wallet.', recovery: 'Sign with the wallet that requested the challenge.' },
  AUTH_SIGNATURE_INVALID: { status: 401, message: 'The signature does not match the challenge.', recovery: 'Sign the exact challenge message with the connected wallet.' },

  // tokens / market data
  TOKEN_MINT_INVALID: { status: 400, message: 'The token mint address is invalid.', recovery: 'Provide a valid Solana SPL token mint address.' },
  TOKEN_METADATA_UNAVAILABLE: { status: 404, message: 'Token metadata could not be verified for this mint.', recovery: 'Verify the mint address; metadata may legitimately be absent on-chain.' },
  TOKEN_NOT_FOUND: { status: 404, message: 'This mint is not known to the market-data provider.', recovery: 'Check the mint address. Unknown mints are not fabricated.' },
  MARKET_DATA_UNAVAILABLE: { status: 503, message: 'Market data is temporarily unavailable.', recovery: 'Retry shortly. Values are never substituted with placeholders.' },
  MARKET_DATA_STALE: { status: 503, message: 'Market data is older than the accepted freshness window.', recovery: 'Retry; treat stale prices as unverified.' },
  MARKET_PROVIDER_FAILED: { status: 502, message: 'The market-data provider failed.', recovery: 'Retry shortly.' },
  DEXSCREENER_UNAVAILABLE: { status: 502, message: 'DEX Screener data is unavailable.', recovery: 'Retry shortly.' },
  PRICE_UNAVAILABLE: { status: 404, message: 'No reliable price is available for this token.', recovery: 'No valuation is shown rather than an invented price.' },
  TOKEN_ACCOUNTS_UNAVAILABLE: { status: 503, message: 'Token accounts could not be read.', recovery: 'Retry later.' },

  // trading
  TRADING_DISABLED: { status: 403, message: 'Mainnet trading is not enabled for this release.', recovery: 'Trading remains closed until its release gates are satisfied.' },
  TRADING_NOT_READY: { status: 503, message: 'Trading readiness checks have not passed.', recovery: 'Trading cannot proceed while a readiness requirement is unmet.' },
  JUPITER_QUOTE_FAILED: { status: 502, message: 'A swap quote could not be obtained.', recovery: 'Adjust the amount or retry. No transaction was created.' },
  JUPITER_SWAP_FAILED: { status: 502, message: 'The swap transaction could not be built.', recovery: 'Retry the quote. Nothing was signed or submitted.' },
  QUOTE_EXPIRED: { status: 410, message: 'This quote is no longer fresh enough to execute.', recovery: 'Request a new quote and review the updated execution details.' },
  QUOTE_MISMATCH: { status: 400, message: 'The supplied quote does not match the server-issued quote.', recovery: 'Start a new quote through the API and do not modify it.' },
  INSECURE_SLIPPAGE: { status: 400, message: 'The requested slippage is outside the permitted range.', recovery: 'Choose slippage between 1 and 3000 basis points.' },
  PRICE_IMPACT_TOO_HIGH: { status: 400, message: 'The quoted price impact exceeds the configured safety limit.', recovery: 'Reduce the trade size or split the trade.' },
  INSUFFICIENT_TOKEN_BALANCE: { status: 400, message: 'The wallet balance is insufficient for this trade plus fees.', recovery: 'Reduce the amount or add funds to the wallet.' },
  SWAP_SIMULATION_FAILED: { status: 422, message: 'Transaction simulation failed; the swap was not submitted.', recovery: 'Review the simulation error. Nothing was signed or sent to the network.' },
  TRANSACTION_SUBMISSION_FAILED: { status: 502, message: 'The signed transaction could not be submitted.', recovery: 'Reconcile the transaction status before retrying. Do not resubmit blindly.' },
  TRANSACTION_CONFIRMATION_TIMEOUT: { status: 504, message: 'The transaction was submitted but has not confirmed in the expected window.', recovery: 'Reconcile by signature. It may still confirm or may have expired.' },
  TRANSACTION_REJECTED_BY_NETWORK: { status: 422, message: 'The network rejected the signed transaction.', recovery: 'No state change occurred. Request a new quote before retrying.' },
  TRANSACTION_SIGNATURE_INVALID: { status: 400, message: 'The transaction signature is invalid.', recovery: 'Provide a valid Solana transaction signature.' },
  TRANSACTION_NOT_FOUND: { status: 404, message: 'No known transaction matches this reference.', recovery: 'Verify the signature or intent identifier.' },
  TRANSACTION_ALREADY_SUBMITTED: { status: 409, message: 'This transaction was already submitted.', recovery: 'Reconcile the existing submission instead of resubmitting.' },
  INTENT_NOT_FOUND: { status: 404, message: 'The swap intent does not exist.', recovery: 'Start a new quote.' },
  INTENT_OWNERSHIP_MISMATCH: { status: 403, message: 'This swap intent belongs to another wallet session.', recovery: 'Sign in with the wallet that created the intent.' },
  INTENT_STATE_CONFLICT: { status: 409, message: 'The swap intent is not in a state that allows this action.', recovery: 'Re-load the intent and continue from its current state.' },
  INTENT_MESSAGE_MISMATCH: { status: 400, message: 'The signed message does not match the prepared transaction.', recovery: 'Sign exactly the prepared transaction. It was modified or replaced.' },
  INTENT_FEE_PAYER_MISMATCH: { status: 400, message: 'The signed transaction pays fees from an unexpected wallet.', recovery: 'Sign the prepared transaction unmodified.' },
  DUPLICATE_OPERATION: { status: 409, message: 'A duplicate request was detected.', recovery: 'Use the original operation reference instead of repeating the request.' },
  WALLET_NETWORK_UNSUPPORTED: { status: 400, message: 'The wallet is not on Solana Mainnet Beta.', recovery: 'Switch the wallet to Solana Mainnet Beta. No other network is supported.' },
  AUTOMATION_DISABLED: { status: 403, message: 'Automated trading has not been enabled for this release.', recovery: 'This capability opens only after its own release gates pass.' },
  AUTOMATION_LIMIT_EXCEEDED: { status: 400, message: 'This automation request exceeds a configured risk limit.', recovery: 'Lower the amount or adjust your configured limits.' },
  LAUNCHPAD_DISABLED: { status: 403, message: 'Launchpad is not enabled for this release.', recovery: 'Launchpad opens only after its own release gates pass.' },
  STAKING_DISABLED: { status: 403, message: 'Staking is not enabled for this release.', recovery: 'Staking opens only after its own release gates pass.' },

  // generic
  VALIDATION_FAILED: { status: 400, message: 'The request payload is invalid.', recovery: 'Correct the highlighted fields and retry.' },
  ROUTE_NOT_FOUND: { status: 404, message: 'This endpoint does not exist.', recovery: 'Check the endpoint and try again.' },
  INTERNAL_ERROR: { status: 500, message: 'The request could not be completed.', recovery: 'Retry and contact support with the reference ID if the problem persists.' },
};

export type ErrorCode = keyof typeof ERROR_CODES;

export function isKnownErrorCode(code: string): code is ErrorCode {
  return Object.prototype.hasOwnProperty.call(ERROR_CODES, code);
}

export type ApiErrorBody = {
  error: {
    code: string;
    message: string;
    operation: string;
    timestamp: string;
    referenceId: string;
    recovery: string;
    retryAfterSeconds?: number;
    details?: unknown;
  };
};

export function buildErrorBody(
  code: ErrorCode,
  context: { operation: string; referenceId: string; details?: unknown },
): ApiErrorBody {
  const def = ERROR_CODES[code];
  return {
    error: {
      code,
      message: def.message,
      operation: context.operation,
      timestamp: new Date().toISOString(),
      referenceId: context.referenceId,
      recovery: def.recovery,
      ...('retryAfterSeconds' in def && def.retryAfterSeconds ? { retryAfterSeconds: def.retryAfterSeconds } : {}),
      ...(context.details === undefined ? {} : { details: context.details }),
    },
  };
}

/** Typed error thrown by services; the Fastify handler maps it to a safe response. */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly details?: unknown;
  constructor(code: ErrorCode, options?: { details?: unknown; cause?: unknown }) {
    super(ERROR_CODES[code].message);
    this.name = 'AppError';
    this.code = code;
    this.details = options?.details;
    // `Error.cause` depends on the `es2022.error` lib being present. That lib is
    // inferred from `target` here but resolved differently by the deployment
    // toolchain, so assigning through a narrowed view keeps this file compiling
    // under either resolution instead of failing a production build.
    if (options?.cause !== undefined) (this as { cause?: unknown }).cause = options.cause;
  }
}
