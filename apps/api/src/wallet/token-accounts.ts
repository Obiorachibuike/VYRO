import { address } from '@solana/kit';
import { z } from 'zod';
import { createMainnetRpc, MAINNET_GENESIS, verifyMainnet } from '../solana/network.js';
import { parseRawAmount } from '../solana/amounts.js';
import { TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from '../solana/constants.js';

// Re-exported for existing callers; the canonical definitions live in solana/constants.
export { TOKEN_PROGRAM, TOKEN_2022_PROGRAM };
export const programs = [TOKEN_PROGRAM, TOKEN_2022_PROGRAM] as const;

const parsed = z.object({
  program: z.string(),
  parsed: z.object({ type: z.literal('account'), info: z.object({
    owner: z.string(), mint: z.string(), state: z.string(),
    tokenAmount: z.object({ amount: z.string().regex(/^\d+$/), decimals: z.number().int().min(0).max(255) }),
  }) }),
});

export type TokenAccount = { address: string; mint: string; amount: string; decimals: number; state: string };
export type TokenAccountSnapshot = { programs: { program: string; slot: string; accounts: TokenAccount[]; unparsed: number }[] };
export type TokenAccountsReader = (owner: string) => Promise<TokenAccountSnapshot>;

/**
 * Reads finalized SPL Token and Token-2022 accounts for an owner (preserved from
 * PR #6 with its slot/commitment and exact-amount guarantees).
 *
 * Additions: frozen/no-mint accounts are still returned (state is reported, not
 * filtered away) and amounts are validated as integers before reaching callers.
 */
export function createTokenAccountsReader(rpcUrl: string): TokenAccountsReader {
  const rpc = createMainnetRpc(rpcUrl);
  return async owner => {
    const ownerAddress = address(owner);
    const signal = AbortSignal.timeout(15000);
    await verifyMainnet(rpc, signal);
    const result = await Promise.all(programs.map(async program => {
      const response = await rpc.getTokenAccountsByOwner(ownerAddress, { programId: address(program) }, { encoding: 'jsonParsed', commitment: 'finalized' }).send({ abortSignal: signal });
      const accounts: TokenAccount[] = [];
      let unparsed = 0;
      for (const item of response.value) {
        if (String(item.account.owner) !== program) throw new Error('Unexpected token program owner');
        const data = parsed.safeParse(item.account.data);
        if (!data.success) { unparsed++; continue; }
        const info = data.data.parsed.info;
        if (info.owner !== owner) throw new Error('Unexpected token account authority');
        parseRawAmount(info.tokenAmount.amount); // reject non-integer payloads early
        accounts.push({ address: address(item.pubkey), mint: address(info.mint), amount: info.tokenAmount.amount, decimals: info.tokenAmount.decimals, state: info.state });
      }
      return { program, slot: response.context.slot.toString(), accounts, unparsed };
    }));
    return { programs: result };
  };
}

/** Aggregates raw amounts per mint across both programs (an owner may hold both). */
export function aggregateByMint(snapshot: TokenAccountSnapshot): { mint: string; program: string; rawAmount: string; decimals: number; accounts: number; states: string[] }[] {
  const byMint = new Map<string, { mint: string; program: string; raw: bigint; decimals: number; accounts: number; states: string[] }>();
  for (const group of snapshot.programs) {
    for (const account of group.accounts) {
      const key = `${group.program}:${account.mint}`;
      const current = byMint.get(key);
      if (current) {
        current.raw += BigInt(account.amount);
        current.accounts += 1;
        if (!current.states.includes(account.state)) current.states.push(account.state);
      } else {
        byMint.set(key, { mint: account.mint, program: group.program, raw: BigInt(account.amount), decimals: account.decimals, accounts: 1, states: [account.state] });
      }
    }
  }
  return [...byMint.values()]
    .filter(entry => entry.raw > 0n)
    .map(entry => ({ mint: entry.mint, program: entry.program, rawAmount: entry.raw.toString(), decimals: entry.decimals, accounts: entry.accounts, states: entry.states }));
}

export { MAINNET_GENESIS };
