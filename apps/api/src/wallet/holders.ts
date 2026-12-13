import { address } from '@solana/kit';
import { z } from 'zod';
import { createMainnetRpc, verifyMainnet } from '../solana/network.js';
import type { HolderDistribution } from '../market/types.js';
import { formatRawAmount, parseRawAmount } from '../solana/amounts.js';

const largestAccount = z.object({
  address: z.string(),
  amount: z.string().regex(/^\d+$/),
  decimals: z.number().int().min(0).max(255),
  uiAmountString: z.string().optional(),
});

const response = z.object({
  context: z.object({ slot: z.number() }),
  value: z.array(largestAccount),
});

export type HolderReader = (mint: string) => Promise<HolderDistribution>;

/**
 * Holder concentration from RPC `getTokenLargestAccounts` (finalized).
 *
 * Limitations are stated rather than hidden:
 * - The RPC returns at most the largest accounts, not the full distribution.
 * - Liquidity pool vaults and program-owned accounts appear as holders, which
 *   inflates apparent concentration for legitimately distributed tokens.
 * - The mint and freeze authorities are reported in response but not folded in.
 */
export function createHolderReader(rpcUrl: string, totalAccounts?: (mint: string) => Promise<number | null>): HolderReader {
  const rpc = createMainnetRpc(rpcUrl);
  return async (mint) => {
    const signal = AbortSignal.timeout(12000);
    await verifyMainnet(rpc, signal);
    const result = response.parse(await rpc.getTokenLargestAccounts(address(mint), { commitment: 'finalized' }).send({ abortSignal: signal }));
    const amounts = result.value.map(item => ({ address: item.address, raw: parseRawAmount(item.amount), decimals: item.decimals }));
    const supply = amounts.reduce((total, item) => total + item.raw, 0n);
    const topHolders = amounts.map(item => ({
      address: item.address,
      rawAmount: item.raw.toString(),
      sharePct: supply === 0n ? '0' : formatRawAmount((item.raw * 10_000n) / supply, 2),
    }));
    const total = await totalAccounts?.(mint).catch(() => null) ?? null;
    return {
      topHolders,
      totalAccounts: total,
      observedAt: new Date().toISOString(),
      provider: 'solana-rpc',
      limitations: [
        'Only the largest token accounts are returned by RPC; the full holder distribution is not enumerated.',
        'Liquidity pool vaults and exchange wallets can appear as concentrated holders.',
        'Share percentages are relative to the sum of the largest accounts, not total supply.',
      ],
    };
  };
}
