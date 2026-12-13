import { METAPLEX_METADATA_PROGRAM } from '../solana/constants.js';
import { address } from '@solana/kit';
import { z } from 'zod';
import { createMainnetRpc, verifyMainnet } from '../solana/network.js';
import { TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from './token-accounts.js';

export const metadataAddress = METAPLEX_METADATA_PROGRAM;

export type MintObservation = {
  mint: string;
  program: typeof TOKEN_PROGRAM | typeof TOKEN_2022_PROGRAM;
  decimals: number;
  supply: string;
  mintAuthority: string | null;
  freezeAuthority: string | null;
  isInitialized: boolean;
  /** Token-2022 extension names observed on the mint account. */
  extensions: string[];
  /** Mint metadata read from the Metaplex metadata PDA, if present. */
  metadata: { name: string; symbol: string; uri: string | null } | null;
  slot: string;
};

export type MintReader = (mint: string) => Promise<MintObservation>;

const tokenAmount = z.object({ amount: z.string(), decimals: z.number(), uiAmountString: z.string().optional() });

const tokenMintParsed = z.object({
  program: z.string(),
  parsed: z.object({
    type: z.literal('mint'),
    info: z.object({
      decimals: z.number().int().min(0).max(255),
      supply: z.string().regex(/^\d+$/),
      mintAuthority: z.string().nullable(),
      freezeAuthority: z.string().nullable(),
      isInitialized: z.boolean(),
      extensions: z.array(z.object({ extension: z.string() })).optional(),
    }),
  }),
});

export type AccountInfo = {
  owner: string;
  data: unknown;
  space?: number | bigint;
  /** Slot at which the RPC observed the account. */
  slot?: string;
};

/**
 * Fetches raw account JSON so mint state and Token-2022 extensions can be
 * inspected without trusting a third-party metadata aggregator for on-chain facts.
 */
export type AccountFetcher = (pubkey: string) => Promise<AccountInfo | null>;

export function createAccountFetcher(rpcUrl: string): AccountFetcher {
  const rpc = createMainnetRpc(rpcUrl);
  return async (pubkey) => {
    const signal = AbortSignal.timeout(12000);
    await verifyMainnet(rpc, signal);
    const response = await rpc.getAccountInfo(address(pubkey), { encoding: 'jsonParsed', commitment: 'finalized' }).send({ abortSignal: signal });
    if (!response.value) return null;
    return {
      owner: String(response.value.owner),
      data: response.value.data,
      space: response.value.space,
      slot: response.context.slot.toString(),
    };
  };
}

/** Minimal Metaplex metadata decoder: borsh layout with 5 string fields after the key/update authority. */
export function decodeMetaplexMetadata(base64: string): { name: string; symbol: string; uri: string | null } | null {
  let bytes: Uint8Array;
  try { bytes = new Uint8Array(Buffer.from(base64, 'base64')); } catch { return null; }
  // key(1) + updateAuthority(32) + mint(32) then four length-prefixed strings: name, symbol, uri, ...
  let offset = 1 + 32 + 32;
  const readString = (): string | null => {
    if (offset + 4 > bytes.length) return null;
    const length = (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;
    offset += 4;
    if (length > 2000 || offset + length > bytes.length) return null;
    const slice = bytes.slice(offset, offset + length);
    offset += length;
    try { return new TextDecoder().decode(slice).replace(/\u0000+$/g, '').trim(); } catch { return null; }
  };
  try {
    const name = readString();
    const symbol = readString();
    const uri = readString();
    if (name === null || symbol === null) return null;
    return { name: name || 'Unknown token', symbol: symbol || '???', uri: uri || null };
  } catch {
    return null;
  }
}

/**
 * Reads mint facts from Mainnet.
 *
 * Authority presence is evidence, never a safety verdict: a disabled mint
 * authority is reported as a fact, and a freeze-capable mint is flagged by the
 * risk engine rather than here.
 */
export function createMintReader(fetcher: AccountFetcher = createAccountFetcher('https://api.mainnet-beta.solana.com')): MintReader {
  return async (mint) => {
    address(mint); // validate base58
    const info = await fetcher(mint);
    if (!info) throw Object.assign(new Error('Mint account not found'), { code: 'MINT_ACCOUNT_MISSING' });
    const program = info.owner === TOKEN_2022_PROGRAM ? TOKEN_2022_PROGRAM : info.owner === TOKEN_PROGRAM ? TOKEN_PROGRAM : null;
    if (!program) throw Object.assign(new Error('Not a token mint'), { code: 'MINT_PROGRAM_UNSUPPORTED' });
    const parsed = tokenMintParsed.safeParse(info.data);
    if (!parsed.success) throw Object.assign(new Error('Mint account could not be parsed'), { code: 'MINT_PARSE_FAILED' });
    const detail = parsed.data.parsed.info;
    const metadata = await readMetadata(fetcher, mint);
    return {
      mint,
      program,
      decimals: detail.decimals,
      supply: detail.supply,
      mintAuthority: detail.mintAuthority,
      freezeAuthority: detail.freezeAuthority,
      isInitialized: detail.isInitialized,
      extensions: (detail.extensions ?? []).map(extension => extension.extension).sort(),
      metadata,
      slot: info.slot ?? '0',
    };
  };
}

async function readMetadata(fetcher: AccountFetcher, mint: string): Promise<{ name: string; symbol: string; uri: string | null } | null> {
  try {
    const { getAddressEncoder, getProgramDerivedAddress, getUtf8Encoder, address: toAddress } = await import('@solana/kit');
    const [pda] = await getProgramDerivedAddress({
      programAddress: toAddress(metadataAddress),
      seeds: [
        getUtf8Encoder().encode('metadata'),
        getAddressEncoder().encode(toAddress(metadataAddress)),
        getAddressEncoder().encode(toAddress(mint)),
      ],
    });
    const account = await fetcher(pda);
    if (!account || account.owner !== metadataAddress) return null;
    const data = account.data as { 0?: string } | string;
    const base64 = typeof data === 'string' ? data : data?.[0];
    if (!base64) return null;
    return decodeMetaplexMetadata(base64);
  } catch {
    return null;
  }
}

export { tokenAmount };
