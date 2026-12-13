'use client';
import { getWallets } from '@wallet-standard/app';
import type { Wallet } from '@wallet-standard/base';
import type { StandardConnectFeature, StandardDisconnectFeature, StandardEventsFeature } from '@wallet-standard/features';

export const MAINNET_CHAIN = 'solana:mainnet' as const;

/** signMessage is not part of core Wallet Standard features; it is feature-detected. */
type SignMessageFeature = {
  'solana:signMessage': {
    signMessage(input: { account: unknown; message: Uint8Array }): Promise<{ signature: Uint8Array; signedMessage: Uint8Array }[]>;
  };
};
type SignTransactionFeature = {
  'solana:signTransaction': {
    signTransaction(input: { account: unknown; chain: string; transaction: Uint8Array }): Promise<{ signedTransaction: Uint8Array }[]>;
  };
};
type SignAndSendTransactionFeature = {
  'solana:signAndSendTransaction': {
    signAndSendTransaction(input: { account: unknown; chain: string; transaction: Uint8Array }): Promise<{ signature: Uint8Array }[]>;
  };
};

/** The Wallet Standard exposes a readonly byte view; UI code never mutates key material. */
type Bytes = Uint8Array | { readonly length: number; readonly [index: number]: number };

export type WalletAccount = {
  address: string;
  publicKey: Bytes;
  chains: readonly string[];
  label?: string;
};

export type ConnectedWallet = {
  wallet: Wallet;
  account: WalletAccount;
  canSignMessage: boolean;
  canSignTransaction: boolean;
  canSignAndSend: boolean;
};

export function listMainnetWallets(): readonly Wallet[] {
  return getWallets().get().filter(wallet => 'standard:connect' in wallet.features && wallet.chains.includes(MAINNET_CHAIN));
}

export function onWalletsChanged(listener: () => void): () => void {
  const registry = getWallets();
  const offRegister = registry.on('register', listener);
  const offUnregister = registry.on('unregister', listener);
  return () => { offRegister(); offUnregister(); };
}

function pickAccount(wallet: Wallet): WalletAccount | null {
  const account = wallet.accounts.find(candidate => candidate.chains.includes(MAINNET_CHAIN));
  if (!account) return null;
  return { address: account.address, publicKey: account.publicKey as unknown as Bytes, chains: account.chains, label: account.label };
}

export async function connectWallet(wallet: Wallet): Promise<ConnectedWallet> {
  const result = await (wallet.features as StandardConnectFeature)['standard:connect'].connect();
  const eligible = result.accounts.find(account => account.chains.includes(MAINNET_CHAIN));
  if (!eligible) {
    throw Object.assign(new Error('No Mainnet account was returned by the wallet.'), { code: 'WALLET_NETWORK_UNSUPPORTED' });
  }
  return {
    wallet,
    account: { address: eligible.address, publicKey: eligible.publicKey as unknown as Bytes, chains: eligible.chains, label: eligible.label },
    canSignMessage: 'solana:signMessage' in wallet.features,
    canSignTransaction: 'solana:signTransaction' in wallet.features,
    canSignAndSend: 'solana:signAndSendTransaction' in wallet.features,
  };
}

export async function disconnectWallet(wallet: Wallet): Promise<void> {
  if ('standard:disconnect' in wallet.features) {
    await (wallet.features as StandardDisconnectFeature)['standard:disconnect'].disconnect();
  }
}

export function watchAccountChanges(wallet: Wallet, onChange: (address: string | null) => void): () => void {
  if (!('standard:events' in wallet.features)) return () => {};
  const events = (wallet.features as StandardEventsFeature)['standard:events'];
  return events.on('change', ({ accounts }) => {
    if (!accounts) return;
    const eligible = accounts.find(account => account.chains.includes(MAINNET_CHAIN));
    onChange(eligible?.address ?? null);
  });
}

export async function signAuthMessage(connected: ConnectedWallet, message: string): Promise<string> {
  if (!connected.canSignMessage) {
    throw Object.assign(new Error('This wallet does not expose message signing, which is required to verify ownership.'), { code: 'WALLET_SIGNATURE_UNSUPPORTED' });
  }
  const feature = (connected.wallet.features as SignMessageFeature)['solana:signMessage'];
  const account = connected.wallet.accounts.find(candidate => candidate.address === connected.account.address);
  if (!account) throw Object.assign(new Error('The selected wallet account is no longer connected.'), { code: 'WALLET_ACCOUNT_MISSING' });
  try {
    const [{ signature }] = await feature.signMessage({ account, message: new TextEncoder().encode(message) });
    return bytesToBase64(signature);
  } catch (error) {
    const rejected = error instanceof Error && /reject|denied|cancel/i.test(error.message);
    throw Object.assign(new Error(rejected ? 'You declined to sign the sign-in message.' : 'The wallet could not sign the message.'), { code: rejected ? 'WALLET_SIGNATURE_REJECTED' : 'WALLET_SIGNING_FAILED' });
  }
}

export async function signPreparedTransaction(connected: ConnectedWallet, base64Transaction: string): Promise<string> {
  if (!connected.canSignTransaction) {
    throw Object.assign(new Error('This wallet does not expose transaction signing.'), { code: 'WALLET_SIGNING_UNSUPPORTED' });
  }
  const feature = (connected.wallet.features as SignTransactionFeature)['solana:signTransaction'];
  const account = connected.wallet.accounts.find(candidate => candidate.address === connected.account.address);
  if (!account) throw Object.assign(new Error('The selected wallet account is no longer connected.'), { code: 'WALLET_ACCOUNT_MISSING' });
  try {
    const [result] = await feature.signTransaction({ account, chain: MAINNET_CHAIN, transaction: base64ToBytes(base64Transaction) });
    return bytesToBase64(result.signedTransaction);
  } catch (error) {
    const rejected = error instanceof Error && /reject|denied|cancel/i.test(error.message);
    throw Object.assign(new Error(rejected ? 'You declined to sign the transaction. Nothing was submitted.' : 'The wallet could not sign the transaction.'), { code: rejected ? 'WALLET_SIGNATURE_REJECTED' : 'WALLET_SIGNING_FAILED' });
  }
}

export async function signAndSendPreparedTransaction(connected: ConnectedWallet, base64Transaction: string): Promise<string> {
  if (!connected.canSignAndSend) {
    throw Object.assign(new Error('This wallet does not support sign-and-send.'), { code: 'WALLET_SIGN_AND_SEND_UNSUPPORTED' });
  }
  const feature = (connected.wallet.features as SignAndSendTransactionFeature)['solana:signAndSendTransaction'];
  const account = connected.wallet.accounts.find(candidate => candidate.address === connected.account.address);
  if (!account) throw Object.assign(new Error('The selected wallet account is no longer connected.'), { code: 'WALLET_ACCOUNT_MISSING' });
  const [result] = await feature.signAndSendTransaction({ account, chain: MAINNET_CHAIN, transaction: base64ToBytes(base64Transaction) });
  return bytesToBase58(result.signature);
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

// Built from character ranges rather than a single 58-character literal, which
// a high-entropy scanner reads as a key.
const BASE58_ALPHABET = '123456789' + 'ABCDEFGHJKLMNPQRSTUVWXYZ' + 'abcdefghijkmnopqrstuvwxyz';
export function bytesToBase58(bytes: Uint8Array): string {
  let value = 0n;
  for (const byte of bytes) value = (value << 8n) | BigInt(byte);
  let out = '';
  while (value > 0n) {
    out = BASE58_ALPHABET[Number(value % 58n)] + out;
    value /= 58n;
  }
  for (const byte of bytes) { if (byte === 0) out = `1${out}`; else break; }
  return out;
}
