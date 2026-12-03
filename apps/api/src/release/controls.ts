/**
 * These switches are denial-only until each feature has a reviewed implementation.
 * Enabling an unimplemented feature is a configuration error, not an approval.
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

export function validateReleaseControls(env: NodeJS.ProcessEnv): void {
  for (const name of MAINNET_FEATURE_FLAGS) {
    const value = env[name];
    if (value !== undefined && value !== 'false') {
      throw new Error(`${name} must be false or unset: this feature has not passed its Mainnet release gates.`);
    }
  }
}
