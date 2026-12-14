'use client';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  connectWallet, disconnectWallet, listMainnetWallets, onWalletsChanged, signAuthMessage,
  signPreparedTransaction, signAndSendPreparedTransaction, watchAccountChanges,
  type ConnectedWallet,
} from '../lib/wallet';
import { registerMobileWallets } from '../lib/wallet-mobile';
import { detectMobile, isAndroid, mobileWalletLinks } from '../lib/wallet-browse';
import { api, ApiRequestError, type Session } from '../lib/api';

type AuthState =
  | { status: 'anonymous' }
  | { status: 'authenticating'; step: 'challenge' | 'signing' | 'verifying' }
  | { status: 'authenticated'; wallet: string; userId: string };

export type WalletContextValue = {
  wallets: ReturnType<typeof listMainnetWallets>;
  connected: ConnectedWallet | null;
  auth: AuthState;
  error: { code: string; message: string; recovery?: string } | null;
  clearError: () => void;
  connecting: boolean;
  connectingTo: string | null;
  connect: (name: string) => Promise<void>;
  disconnect: () => Promise<void>;
  signIn: () => Promise<void>;
  signTransaction: (base64Transaction: string) => Promise<string>;
  signAndSendTransaction: (base64Transaction: string) => Promise<string>;
  address: string | null;
  authenticated: boolean;
};

const WalletContext = createContext<WalletContextValue | null>(null);

function toUiError(error: unknown): { code: string; message: string; recovery?: string } {
  if (error instanceof ApiRequestError) return { code: error.code, message: error.message, recovery: error.recovery ?? undefined };
  if (error && typeof error === 'object' && 'code' in error && 'message' in error) {
    return { code: String((error as { code: unknown }).code), message: String((error as { message: unknown }).message) };
  }
  return { code: 'UNKNOWN', message: error instanceof Error ? error.message : 'The request could not be completed.' };
}

/**
 * Wallet + session state.
 *
 * Connecting a wallet is not authentication. A session exists only after the
 * wallet signs the server-issued challenge and the API verifies it. Changing
 * accounts or disconnecting ends the session locally and revokes it remotely.
 */
export function WalletProvider({ children }: { children: ReactNode }) {
  const [wallets, setWallets] = useState(listMainnetWallets);
  const [connected, setConnected] = useState<ConnectedWallet | null>(null);
  const [auth, setAuth] = useState<AuthState>({ status: 'anonymous' });
  const [error, setError] = useState<WalletContextValue['error']>(null);
  const [connectingTo, setConnectingTo] = useState<string | null>(null);
  const generation = useRef(0);

  useEffect(() => {
    const update = () => setWallets(listMainnetWallets());
    update();
    return onWalletsChanged(update);
  }, []);

  // On Android the wallet is a native app, so an adapter has to publish it into
  // the registry before anything can be listed. Registration is idempotent and
  // resolves false anywhere it cannot apply (desktop, iOS, blocked import); the
  // registry listener above then reports whatever it added.
  useEffect(() => {
    void registerMobileWallets();
  }, []);

  // Resume a server session on load (the cookie is httpOnly; only the API can confirm it).
  useEffect(() => {
    let cancelled = false;
    api.get<Session>('/v1/auth/session')
      .then(session => {
        if (cancelled) return;
        if (session.authenticated && session.wallet && session.userId) setAuth({ status: 'authenticated', wallet: session.wallet, userId: session.userId });
      })
      .catch(() => { /* anonymous */ });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!connected) return;
    return watchAccountChanges(connected.wallet, address => {
      generation.current += 1;
      if (!address) {
        setConnected(null);
        setAuth({ status: 'anonymous' });
        setError({ code: 'WALLET_DISCONNECTED', message: 'The wallet disconnected or removed its Mainnet account.' });
        return;
      }
      setConnected(previous => previous ? { ...previous, account: { ...previous.account, address } } : previous);
      setAuth({ status: 'anonymous' });
      setError({ code: 'WALLET_ACCOUNT_CHANGED', message: 'The active wallet account changed. Sign in again to verify ownership of this account.' });
    });
  }, [connected]);

  const revokeSession = useCallback(async () => {
    await api.post('/v1/auth/logout').catch(() => {});
  }, []);

  const connect = useCallback(async (name: string) => {
    const wallet = listMainnetWallets().find(candidate => candidate.name === name);
    if (!wallet) {
      setError({ code: 'WALLET_NOT_FOUND', message: `No Mainnet wallet named ${name} is available. Refresh and try again.` });
      return;
    }
    setConnectingTo(name);
    setError(null);
    try {
      const result = await connectWallet(wallet);
      setConnected(result);
      setAuth({ status: 'anonymous' });
    } catch (caught) {
      const ui = toUiError(caught);
      setError({ code: ui.code === 'UNKNOWN' ? 'WALLET_CONNECTION_REJECTED' : ui.code, message: ui.message, recovery: 'Approve the connection request in your wallet and retry.' });
    } finally {
      setConnectingTo(null);
    }
  }, []);

  const signIn = useCallback(async () => {
    if (!connected) {
      setError({ code: 'WALLET_NOT_CONNECTED', message: 'Connect a wallet before signing in.' });
      return;
    }
    if (!connected.canSignMessage) {
      setError({ code: 'WALLET_SIGNATURE_UNSUPPORTED', message: 'This wallet does not support message signing, which is required to verify ownership.', recovery: 'Use a wallet that supports solana:signMessage.' });
      return;
    }
    setError(null);
    setAuth({ status: 'authenticating', step: 'challenge' });
    try {
      const challenge = await api.post<{ message: string; nonce: string; wallet: string; expiresAt: string }>('/v1/auth/challenge', { wallet: connected.account.address });
      setAuth({ status: 'authenticating', step: 'signing' });
      const signature = await signAuthMessage(connected, challenge.message);
      setAuth({ status: 'authenticating', step: 'verifying' });
      const verified = await api.post<{ authenticated: boolean; wallet: string; userId?: string }>('/v1/auth/verify', {
        wallet: connected.account.address,
        nonce: challenge.nonce,
        signature,
      });
      setAuth({ status: 'authenticated', wallet: verified.wallet, userId: verified.userId ?? connected.account.address });
    } catch (caught) {
      setAuth({ status: 'anonymous' });
      const ui = toUiError(caught);
      setError({ code: ui.code, message: ui.message, recovery: ui.recovery ?? 'Sign the exact challenge message with the connected wallet, then retry.' });
    }
  }, [connected]);

  const disconnect = useCallback(async () => {
    generation.current += 1;
    try {
      await revokeSession();
    } finally {
      if (connected) await disconnectWallet(connected.wallet).catch(() => {});
      setConnected(null);
      setAuth({ status: 'anonymous' });
      setError(null);
    }
  }, [connected, revokeSession]);

  const signTransaction = useCallback(async (base64Transaction: string) => {
    if (!connected) throw Object.assign(new Error('Connect a wallet before signing.'), { code: 'WALLET_NOT_CONNECTED' });
    return signPreparedTransaction(connected, base64Transaction);
  }, [connected]);

  const signAndSendTransaction = useCallback(async (base64Transaction: string) => {
    if (!connected) throw Object.assign(new Error('Connect a wallet before signing.'), { code: 'WALLET_NOT_CONNECTED' });
    return signAndSendPreparedTransaction(connected, base64Transaction);
  }, [connected]);

  const value = useMemo<WalletContextValue>(() => ({
    wallets,
    connected,
    auth,
    error,
    clearError: () => setError(null),
    connecting: connectingTo !== null,
    connectingTo,
    connect,
    disconnect,
    signIn,
    signTransaction,
    signAndSendTransaction,
    address: connected?.account.address ?? null,
    authenticated: auth.status === 'authenticated',
  }), [wallets, connected, auth, error, connectingTo, connect, disconnect, signIn, signTransaction, signAndSendTransaction]);

  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

export function useWallet(): WalletContextValue {
  const context = useContext(WalletContext);
  if (!context) throw new Error('useWallet must be used inside WalletProvider');
  return context;
}

type Device = { mobile: boolean; android: boolean; location: { href: string; origin: string } | null };

/**
 * Device facts for the wallet modal.
 *
 * Resolved after mount rather than during render: the server has no user agent
 * or pointer, so reading either while rendering would hydrate a different tree
 * than the one that was sent. `location` stays null on the server for the same
 * reason, and `mobileWalletLinks` is given the values only once they exist.
 */
export function useWalletDevice(): Device {
  const [device, setDevice] = useState<Device>({ mobile: false, android: false, location: null });

  useEffect(() => {
    const coarsePointer = window.matchMedia('(pointer: coarse)').matches;
    setDevice({
      mobile: detectMobile(navigator.userAgent, coarsePointer),
      android: isAndroid(navigator.userAgent),
      location: { href: window.location.href, origin: window.location.origin },
    });
  }, []);

  return device;
}
