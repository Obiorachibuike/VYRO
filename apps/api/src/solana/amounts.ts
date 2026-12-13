/**
 * Exact token arithmetic. No floating point is ever used for token quantities.
 *
 * Raw amounts arrive from RPC as decimal strings of integers. They are kept as
 * `bigint` until formatting, and scaling for display uses integer division on
 * strings so numbers beyond `Number.MAX_SAFE_INTEGER` remain exact.
 */

const UINT_STRING = /^[0-9]+$/;
const DECIMAL_STRING = /^[0-9]+(\.[0-9]+)?$/;

export const LAMPORTS_PER_SOL = 1_000_000_000n;

export function parseRawAmount(value: string | bigint | number): bigint {
  if (typeof value === 'bigint') {
    if (value < 0n) throw new Error('Negative raw amount');
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 0) throw new Error('Unsafe raw amount');
    return BigInt(value);
  }
  if (!UINT_STRING.test(value)) throw new Error('Invalid raw amount');
  return BigInt(value);
}

/** Formats a raw integer quantity with the token's decimals, exactly. */
export function formatRawAmount(raw: string | bigint, decimals: number): string {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 255) throw new Error('Invalid decimals');
  const value = parseRawAmount(raw);
  if (decimals === 0) return value.toString();
  const divisor = 10n ** BigInt(decimals);
  const whole = value / divisor;
  const fraction = value % divisor;
  if (fraction === 0n) return whole.toString();
  return `${whole}.${fraction.toString().padStart(decimals, '0').replace(/0+$/, '')}`;
}

/** Converts a decimal user input string into an exact raw amount, rejecting float drift. */
export function parseDecimalToRaw(input: string, decimals: number): bigint {
  if (!DECIMAL_STRING.test(input)) throw new Error('Invalid decimal amount');
  const [whole, fraction = ''] = input.split('.');
  if (fraction.length > decimals) throw new Error('Too many decimal places');
  return BigInt(whole + fraction.padEnd(decimals, '0'));
}

export function formatLamports(lamports: string | bigint): string {
  return formatRawAmount(lamports, 9);
}

/**
 * USD value of an exact token amount.
 *
 * Uses decimal string arithmetic: price (up to 18 dp) x amount / 10^decimals,
 * truncated to 8 dp. Precision loss is bounded and truncation is not rounded
 * up, so a displayed value never overstates holdings.
 */
export function valueUsd(raw: bigint, decimals: number, priceUsd: string): string {
  if (!/^[0-9]+(\.[0-9]+)?$/.test(priceUsd)) throw new Error('Invalid price');
  const [priceWhole, priceFraction = ''] = priceUsd.split('.');
  const scale = 18;
  const scaledPrice = BigInt(priceWhole + priceFraction.padEnd(scale, '0').slice(0, scale));
  const product = raw * scaledPrice; // raw * price * 10^18
  const divisor = 10n ** BigInt(decimals + scale);
  const wholeValue = product / divisor;
  const remainder = product % divisor;
  const fraction = (remainder * 100_000_000n) / divisor; // 8 dp
  return fraction === 0n ? wholeValue.toString() : `${wholeValue}.${fraction.toString().padStart(8, '0').replace(/0+$/, '')}`;
}

/** Integer-only percentage change for chart/table display; never NaN. */
export function percentChange(current: string, previous: string, precision = 2): string | null {
  try {
    const c = parseFixed(current, 18);
    const p = parseFixed(previous, 18);
    if (p === 0n) return null;
    const scaled = ((c - p) * 100n * 10n ** BigInt(precision)) / p;
    const negative = scaled < 0n;
    const abs = negative ? -scaled : scaled;
    const unit = 10n ** BigInt(precision);
    const whole = abs / unit;
    const fraction = abs % unit;
    const rendered = precision === 0 ? `${whole}` : `${whole}.${fraction.toString().padStart(precision, '0')}`;
    return `${negative ? '-' : ''}${rendered}`;
  } catch {
    return null;
  }
}

function parseFixed(value: string, scale: number): bigint {
  if (!/^-?[0-9]+(\.[0-9]+)?$/.test(value)) throw new Error('Invalid fixed point value');
  const negative = value.startsWith('-');
  const [whole, fraction = ''] = (negative ? value.slice(1) : value).split('.');
  if (fraction.length > scale) throw new Error('Precision exceeds scale');
  const result = BigInt(whole + fraction.padEnd(scale, '0'));
  return negative ? -result : result;
}

/** Applies slippage in basis points, rounding down: the user can never receive less than the quote promises. */
export function applySlippage(rawAmount: bigint, slippageBps: number): bigint {
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > 10_000) throw new Error('Invalid slippage');
  return (rawAmount * BigInt(10_000 - slippageBps)) / 10_000n;
}

export const MIN_SLIPPAGE_BPS = 1;
export const MAX_SLIPPAGE_BPS = 3000;

export function validateSlippageBps(value: number): boolean {
  return Number.isInteger(value) && value >= MIN_SLIPPAGE_BPS && value <= MAX_SLIPPAGE_BPS;
}
