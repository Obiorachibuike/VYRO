import { address } from '@solana/kit';
import { z } from 'zod';
import { createMainnetRpc, verifyMainnet } from '../solana/network.js';

const programs = [
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
] as const;
const parsed = z.object({
  program: z.string(),
  parsed: z.object({ type: z.literal('account'), info: z.object({
    owner: z.string(), mint: z.string(), state: z.string(),
    tokenAmount: z.object({ amount: z.string().regex(/^\d+$/), decimals: z.number().int().min(0).max(255) }),
  }) }),
});
export type TokenAccountSnapshot = { programs: { program: string; slot: string; accounts: { address: string; mint: string; amount: string; decimals: number; state: string }[]; unparsed: number }[] };
export type TokenAccountsReader = (owner: string) => Promise<TokenAccountSnapshot>;

export function createTokenAccountsReader(rpcUrl: string): TokenAccountsReader {
  const rpc = createMainnetRpc(rpcUrl);
  return async owner => {
    const ownerAddress = address(owner);
    const signal = AbortSignal.timeout(10000);
    await verifyMainnet(rpc, signal);
    const result = await Promise.all(programs.map(async program => {
      const response = await rpc.getTokenAccountsByOwner(ownerAddress, { programId: address(program) }, { encoding: 'jsonParsed', commitment: 'finalized' }).send({ abortSignal: signal });
      const accounts: TokenAccountSnapshot['programs'][number]['accounts'] = [];
      let unparsed = 0;
      for (const item of response.value) {
        if (String(item.account.owner) !== program) throw new Error('Unexpected token program owner');
        const data = parsed.safeParse(item.account.data);
        if (!data.success) { unparsed++; continue; }
        const info = data.data.parsed.info;
        if (info.owner !== owner) throw new Error('Unexpected token account authority');
        accounts.push({ address: address(item.pubkey), mint: address(info.mint), amount: info.tokenAmount.amount, decimals: info.tokenAmount.decimals, state: info.state });
      }
      return { program, slot: response.context.slot.toString(), accounts, unparsed };
    }));
    return { programs: result };
  };
}
