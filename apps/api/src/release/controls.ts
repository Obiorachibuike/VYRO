/**
 * Release gates.
 *
 * Two independent mechanisms, both of which must agree before a capability can
 * be exercised:
 *  1. Environment flags are denial-only. Anything other than the exact string
 *     `false` or unset is a startup configuration error.
 *  2. A machine-checkable release manifest declares, per capability, whether
 *     implementation, tests, security review, failure handling and operational
 *     monitoring are complete and whether production was explicitly approved.
 *
 * A flag cannot substitute for the manifest: `isCapabilityOpen` requires both.
 * Enabling a flag for a capability whose manifest is incomplete fails closed.
 */
export const MAINNET_FEATURE_FLAGS = [
  'MAINNET_TRADING_ENABLED',
  'MAINNET_LIMIT_ORDERS_ENABLED',
  'MAINNET_SNIPER_ENABLED',
  'MAINNET_COPY_TRADING_ENABLED',
  'MAINNET_TOKEN_LAUNCH_ENABLED',
  'MAINNET_AMM_ENABLED',
  'MAINNET_STAKING_ENABLED',
] as const;

export type Capability =
  | 'trading'
  | 'limitOrders'
  | 'sniper'
  | 'copyTrading'
  | 'tokenLaunch'
  | 'amm'
  | 'staking';

export const CAPABILITY_FLAG: Record<Capability, (typeof MAINNET_FEATURE_FLAGS)[number]> = {
  trading: 'MAINNET_TRADING_ENABLED',
  limitOrders: 'MAINNET_LIMIT_ORDERS_ENABLED',
  sniper: 'MAINNET_SNIPER_ENABLED',
  copyTrading: 'MAINNET_COPY_TRADING_ENABLED',
  tokenLaunch: 'MAINNET_TOKEN_LAUNCH_ENABLED',
  amm: 'MAINNET_AMM_ENABLED',
  staking: 'MAINNET_STAKING_ENABLED',
};

export type ReleaseRequirement =
  | 'implemented'
  | 'testsPassing'
  | 'securityReviewed'
  | 'failureHandlingVerified'
  | 'monitoringAvailable'
  | 'productionApproved';

export const RELEASE_REQUIREMENTS: readonly ReleaseRequirement[] = [
  'implemented', 'testsPassing', 'securityReviewed', 'failureHandlingVerified', 'monitoringAvailable', 'productionApproved',
];

export type ReleaseEntry = Record<ReleaseRequirement, boolean> & { notes: string };

/** `true` only when every release requirement in the manifest is satisfied. */
export function manifestComplete(entry: ReleaseEntry): boolean {
  return RELEASE_REQUIREMENTS.every(requirement => entry[requirement] === true);
}

/**
 * The repository's own statement of release state. It is intentionally all
 * false: no capability has completed independent security review, failure
 * verification, monitoring sign-off or production approval in this codebase.
 * Updating this file is a reviewed change, not an operational toggle.
 */
export const RELEASE_MANIFEST: Record<Capability, ReleaseEntry> = {
  trading: {
    implemented: true,
    testsPassing: true,
    securityReviewed: false,
    failureHandlingVerified: true,
    monitoringAvailable: false,
    productionApproved: false,
    notes: 'Jupiter routing, prepare/review/simulate/confirm/reconcile pipeline implemented and unit-tested with mocked providers. No live Mainnet execution verified; independent security review and production approval outstanding.',
  },
  limitOrders: {
    implemented: false, testsPassing: false, securityReviewed: false, failureHandlingVerified: false, monitoringAvailable: false, productionApproved: false,
    notes: 'Schema and gated API surface only. No order engine, executor or cancellation path.',
  },
  sniper: {
    implemented: false, testsPassing: false, securityReviewed: false, failureHandlingVerified: false, monitoringAvailable: false, productionApproved: false,
    notes: 'Automation schema and risk-limit scaffolding only. No new-token monitor or execution path.',
  },
  copyTrading: {
    implemented: false, testsPassing: false, securityReviewed: false, failureHandlingVerified: false, monitoringAvailable: false, productionApproved: false,
    notes: 'Not implemented beyond persistence scaffolding.',
  },
  tokenLaunch: {
    implemented: false, testsPassing: false, securityReviewed: false, failureHandlingVerified: false, monitoringAvailable: false, productionApproved: false,
    notes: 'No token creation program, no liquidity bootstrap. Requires audited on-chain program.',
  },
  amm: {
    implemented: false, testsPassing: false, securityReviewed: false, failureHandlingVerified: false, monitoringAvailable: false, productionApproved: false,
    notes: 'Liquidity is read from established third-party sources only. No proprietary AMM exists.',
  },
  staking: {
    implemented: false, testsPassing: false, securityReviewed: false, failureHandlingVerified: false, monitoringAvailable: false, productionApproved: false,
    notes: 'Not implemented.',
  },
};

export function missingRequirements(entry: ReleaseEntry): ReleaseRequirement[] {
  return RELEASE_REQUIREMENTS.filter(requirement => entry[requirement] !== true);
}

/** Fail closed on startup for malformed or prematurely enabled flags. */
export function validateReleaseControls(env: NodeJS.ProcessEnv): void {
  for (const name of MAINNET_FEATURE_FLAGS) {
    const value = env[name];
    if (value !== undefined && value !== 'false') {
      throw new Error(`${name} must be false or unset: this feature has not passed its Mainnet release gates.`);
    }
  }
}

export type CapabilityState = {
  capability: Capability;
  enabled: boolean;
  flagSet: boolean;
  missing: ReleaseRequirement[];
};

/**
 * A capability is open only when the operator flag, the manifest and the
 * readiness inputs all agree. The additional runtime inputs let callers deny a
 * capability when, for example, RPC identity or persistence is unhealthy even
 * though the flag is set.
 */
export function capabilityState(
  capability: Capability,
  env: NodeJS.ProcessEnv,
  runtime: { ready?: boolean } = {},
  manifest: Record<Capability, ReleaseEntry> = RELEASE_MANIFEST,
): CapabilityState {
  const flagSet = env[CAPABILITY_FLAG[capability]] === 'true';
  const missing = missingRequirements(manifest[capability]);
  const enabled = flagSet && missing.length === 0 && runtime.ready === true;
  return { capability, enabled, flagSet, missing };
}

export function releaseSummary(env: NodeJS.ProcessEnv) {
  return (Object.keys(CAPABILITY_FLAG) as Capability[]).map(capability => {
    const state = capabilityState(capability, env);
    return { capability, enabled: state.enabled, manifestComplete: state.missing.length === 0 };
  });
}

/**
 * Trading is additionally gated on runtime readiness: a verified Mainnet RPC,
 * applied migrations and a working coordination store. This is deliberately
 * stricter than the per-request checks so a partially configured deployment can
 * never present a live trading surface.
 */
export type TradingReadiness = {
  rpcVerified: boolean;
  databaseReady: boolean;
  redisReady: boolean;
  providersConfigured: boolean;
};

export function tradingReadinessFailures(readiness: TradingReadiness): string[] {
  const failures: string[] = [];
  if (!readiness.rpcVerified) failures.push('mainnet_rpc_unverified');
  if (!readiness.databaseReady) failures.push('database_not_ready');
  if (!readiness.redisReady) failures.push('redis_not_ready');
  if (!readiness.providersConfigured) failures.push('providers_not_configured');
  return failures;
}
