import { describe, expect, it } from 'vitest';
import { capabilityState, missingRequirements, releaseSummary, validateReleaseControls, tradingReadinessFailures, MAINNET_FEATURE_FLAGS, RELEASE_MANIFEST } from './controls.js';

describe('release gates', () => {
  it('accepts only exact false or unset for denial-only flags', () => {
    expect(() => validateReleaseControls({})).not.toThrow();
    expect(() => validateReleaseControls(Object.fromEntries(MAINNET_FEATURE_FLAGS.map(flag => [flag, 'false'])))).not.toThrow();
    for (const flag of MAINNET_FEATURE_FLAGS) {
      for (const value of ['true', '1', '', 'FALSE', 'True', '0']) {
        expect(() => validateReleaseControls({ [flag]: value })).toThrow(flag);
      }
    }
  });

  it('keeps every capability closed by default', () => {
    for (const entry of releaseSummary({})) {
      expect(entry.enabled).toBe(false);
    }
  });

  it('cannot be opened by a flag alone while the manifest is incomplete', () => {
    const state = capabilityState('trading', { MAINNET_TRADING_ENABLED: 'true' }, { ready: true });
    expect(state.flagSet).toBe(true);
    expect(state.enabled).toBe(false);
    expect(state.missing).toEqual(expect.arrayContaining(['securityReviewed', 'monitoringAvailable', 'productionApproved']));
  });

  it('requires runtime readiness in addition to flag and manifest', () => {
    // A synthetic complete manifest must still fail without runtime readiness.
    const manifest = { ...RELEASE_MANIFEST, trading: { ...RELEASE_MANIFEST.trading, securityReviewed: true, monitoringAvailable: true, productionApproved: true } };
    expect(capabilityState('trading', { MAINNET_TRADING_ENABLED: 'true' }, { ready: false }, manifest).enabled).toBe(false);
    expect(capabilityState('trading', { MAINNET_TRADING_ENABLED: 'true' }, { ready: true }, manifest).enabled).toBe(true);
    expect(capabilityState('trading', { MAINNET_TRADING_ENABLED: 'true' }, {}, manifest).enabled).toBe(false);
  });

  it('never reports a gated capability as enabled from an unset flag', () => {
    const manifest = { ...RELEASE_MANIFEST, amm: { ...RELEASE_MANIFEST.amm, implemented: true, testsPassing: true, securityReviewed: true, failureHandlingVerified: true, monitoringAvailable: true, productionApproved: true } };
    expect(capabilityState('amm', {}, { ready: true }, manifest).enabled).toBe(false);
  });

  it('lists all unmet requirements', () => {
    expect(missingRequirements(RELEASE_MANIFEST.sniper)).toEqual(expect.arrayContaining(['implemented', 'testsPassing', 'securityReviewed', 'failureHandlingVerified', 'monitoringAvailable', 'productionApproved']));
  });

  it('classifies runtime trading readiness failures explicitly', () => {
    expect(tradingReadinessFailures({ rpcVerified: false, databaseReady: false, redisReady: false, providersConfigured: false }))
      .toEqual(['mainnet_rpc_unverified', 'database_not_ready', 'redis_not_ready', 'providers_not_configured']);
    expect(tradingReadinessFailures({ rpcVerified: true, databaseReady: true, redisReady: true, providersConfigured: true })).toEqual([]);
  });
});
