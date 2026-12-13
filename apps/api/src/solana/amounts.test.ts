import { describe, expect, it } from 'vitest';
import { applySlippage, formatLamports, formatRawAmount, parseDecimalToRaw, parseRawAmount, percentChange, valueUsd, validateSlippageBps } from './amounts.js';

describe('exact token arithmetic', () => {
  it('formats amounts beyond Number.MAX_SAFE_INTEGER exactly', () => {
    expect(formatRawAmount('9007199254740993', 9)).toBe('9007199.254740993');
    expect(formatRawAmount('1000000000', 9)).toBe('1');
    expect(formatRawAmount('1', 9)).toBe('0.000000001');
    expect(formatRawAmount('12345', 0)).toBe('12345');
    expect(formatLamports("1000000001")).toBe('1.000000001');
  });

  it('rejects invalid raw amounts instead of coercing them', () => {
    for (const value of ['', '-1', '1.5', '1e9', '0x10', ' 1']) {
      expect(() => parseRawAmount(value)).toThrow();
    }
    expect(() => parseRawAmount(1.5)).toThrow();
    expect(() => parseRawAmount(-1)).toThrow();
  });

  it('parses decimal input without floating point drift', () => {
    expect(parseDecimalToRaw('1.5', 9)).toBe(1_500_000_000n);
    expect(parseDecimalToRaw('0.000000001', 9)).toBe(1n);
    expect(parseDecimalToRaw('0.1', 6)).toBe(100_000n);
    expect(() => parseDecimalToRaw('0.1234567891', 9)).toThrow();
    expect(() => parseDecimalToRaw('1e9', 9)).toThrow();
  });

  it('applies slippage by rounding down, never up', () => {
    expect(applySlippage(10_000n, 100)).toBe(9_900n);
    expect(applySlippage(10_001n, 50)).toBe(9_950n); // 10001*9950/10000 = 9950.995 → floored to 9950
    expect(applySlippage(1n, 3000)).toBe(0n);
    expect(() => applySlippage(1n, -1)).toThrow();
    expect(() => applySlippage(1n, 10_001)).toThrow();
  });

  it('computes USD values with bounded, non-overstating precision', () => {
    expect(valueUsd(1_000_000_000n, 9, '1')).toBe('1');
    expect(valueUsd(1_500_000_000n, 9, '0.5')).toBe('0.75');
    // 1 raw unit at 9 decimals with price 2.5 => 0.0000000025 truncated at 8dp => 0.00000000
    expect(valueUsd(1n, 9, '2.5')).toBe('0');
    expect(valueUsd(3n, 0, '0.333333333333333333')).toBe('0.99999999');
    expect(() => valueUsd(1n, 9, 'not-a-price')).toThrow();
  });

  it('computes percentage change without NaN', () => {
    expect(percentChange('110', '100')).toBe('10.00');
    expect(percentChange('90', '100')).toBe('-10.00');
    expect(percentChange('100', '0')).toBeNull();
    expect(percentChange('x', '1')).toBeNull();
  });

  it('validates slippage bounds', () => {
    expect(validateSlippageBps(1)).toBe(true);
    expect(validateSlippageBps(3000)).toBe(true);
    expect(validateSlippageBps(0)).toBe(false);
    expect(validateSlippageBps(3001)).toBe(false);
    expect(validateSlippageBps(50.5)).toBe(false);
  });
});
