import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config.js';
import { MAINNET_FEATURE_FLAGS } from './controls.js';

describe('Mainnet release gates', () => {
  it('keeps all features disabled by default and accepts explicit false', () => {
    expect(loadConfig({}).SOLANA_CLUSTER).toBe('devnet');
    expect(() => loadConfig(Object.fromEntries(MAINNET_FEATURE_FLAGS.map(flag => [flag, 'false'])))).not.toThrow();
  });
  for (const flag of MAINNET_FEATURE_FLAGS) {
    it(`fails closed when ${flag} is enabled or malformed`, () => {
      for (const value of ['true', '1', '', 'FALSE']) {
        expect(() => loadConfig({ [flag]: value })).toThrow(flag);
      }
    });
  }
  it('still rejects a mainnet cluster even when every flag is disabled', () => {
    expect(() => loadConfig({ SOLANA_CLUSTER: 'mainnet-beta' })).toThrow();
  });
});
