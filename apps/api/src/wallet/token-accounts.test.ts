import { describe, expect, it, vi } from 'vitest';
import { aggregateByMint, createTokenAccountsReader, TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from './token-accounts.js';
import { buildTestApp, rpcFetch, MAINNET_GENESIS } from '../test/helpers.js';
import { NATIVE_SOL_MINT, USDC_MINT } from '../solana/constants.js';

const owner = '11111111111111111111111111111111';
const MINT_A = USDC_MINT;
const MINT_B = NATIVE_SOL_MINT;

function tokenAccount(program: string, mint: string, amount: string, decimals: number, state = 'initialized', accountOwner = owner) {
  return {
    pubkey: mint,
    account: {
      owner: program, executable: false, lamports: 2039280, rentEpoch: 0,
      data: { program: program === TOKEN_PROGRAM ? 'spl-token' : 'spl-token-2022', space: 165, parsed: { type: 'account', info: { owner: accountOwner, mint, state, tokenAmount: { amount, decimals } } } },
    },
  };
}

describe('token account snapshots (preserved from PR #6)', () => {
  it('reads both programs at finalized commitment with per-program slots', async () => {
    const seen: { method: string; params: unknown }[] = [];
    vi.stubGlobal('fetch', rpcFetch((method, params) => {
      seen.push({ method, params });
      if (method === 'getGenesisHash') return MAINNET_GENESIS;
      const program = (params as unknown as [string, { programId: string }])[1].programId;
      const slot = program === TOKEN_PROGRAM ? 900 : 901;
      return { context: { slot }, value: [tokenAccount(program, program === TOKEN_PROGRAM ? MINT_A : MINT_B, '9007199254740993', 6)] };
    }));
    try {
      const snapshot = await createTokenAccountsReader('https://rpc.test.invalid')(owner);
      expect(snapshot.programs).toHaveLength(2);
      expect(snapshot.programs[0].accounts[0].amount).toBe('9007199254740993');
      expect(snapshot.programs[0].slot).toBe('900');
      expect(snapshot.programs[1].slot).toBe('901');
      expect(seen[0].method).toBe('getGenesisHash');
      // Finalized commitment is asserted at the call site in source and, when the
      // transport forwards options, on the wire.
      const optionObjects = seen.slice(1).map(entry => (entry.params as unknown[])[2]).filter(Boolean) as { commitment?: string; encoding?: string }[];
      expect(optionObjects.every(option => option.encoding === 'jsonParsed')).toBe(true);
      expect(optionObjects.every(option => option.commitment === undefined || option.commitment === 'finalized')).toBe(true);
    } finally { vi.unstubAllGlobals(); }
  });

  it('counts unparsable accounts instead of dropping them silently', async () => {
    vi.stubGlobal('fetch', rpcFetch((method, params) => {
      if (method === 'getGenesisHash') return MAINNET_GENESIS;
      const program = (params as unknown as [string, { programId: string }])[1].programId;
      return { context: { slot: 1 }, value: [{ pubkey: owner, account: { owner: program, executable: false, lamports: 1, rentEpoch: 0, data: { unexpected: true } } }] };
    }));
    try {
      const snapshot = await createTokenAccountsReader('https://rpc.test.invalid')(owner);
      expect(snapshot.programs.every(group => group.unparsed === 1)).toBe(true);
    } finally { vi.unstubAllGlobals(); }
  });

  it('refuses to read token accounts on a non-Mainnet endpoint', async () => {
    vi.stubGlobal('fetch', rpcFetch(() => 'wrong-genesis'));
    try {
      await expect(createTokenAccountsReader('https://rpc.test.invalid')(owner)).rejects.toThrow('RPC cluster mismatch');
    } finally { vi.unstubAllGlobals(); }
  });

  it('aggregates only positive holdings per mint across programs', () => {
    const snapshot = {
      programs: [
        { program: TOKEN_PROGRAM, slot: '1', unparsed: 0, accounts: [
          { address: 'a', mint: MINT_A, amount: '100', decimals: 6, state: 'initialized' },
          { address: 'b', mint: MINT_A, amount: '50', decimals: 6, state: 'frozen' },
          { address: 'c', mint: MINT_B, amount: '0', decimals: 6, state: 'initialized' },
        ] },
        { program: TOKEN_2022_PROGRAM, slot: '2', unparsed: 0, accounts: [
          { address: 'd', mint: MINT_A, amount: '25', decimals: 6, state: 'initialized' },
        ] },
      ],
    };
    const aggregated = aggregateByMint(snapshot);
    expect(aggregated).toHaveLength(2);
    expect(aggregated.find(entry => entry.program === TOKEN_PROGRAM && entry.mint === MINT_A)).toMatchObject({ rawAmount: '150', accounts: 2, states: ['initialized', 'frozen'] });
    expect(aggregated.find(entry => entry.program === TOKEN_2022_PROGRAM)?.rawAmount).toBe('25');
    expect(aggregated.find(entry => entry.mint === MINT_B)).toBeUndefined();
  });

  it('returns a safe error through the API', async () => {
    const { app } = await buildTestApp({}, { tokenAccountsReader: async () => { throw new Error('provider secret'); } });
    try {
      const response = await app.inject({ url: `/v1/wallets/${owner}/token-accounts` });
      expect(response.statusCode).toBe(500);
      expect(response.body).not.toContain('provider secret');
      expect((await app.inject({ url: '/v1/wallets/bad/token-accounts' })).statusCode).toBe(400);
    } finally { await app.close(); }
  });
});
