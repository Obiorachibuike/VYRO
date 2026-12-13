'use client';

/**
 * Mobile Wallet Adapter registration.
 *
 * On Android, a Solana wallet app cannot inject a provider into Chrome the way a
 * desktop extension injects one into Chrome on a laptop. Mobile Wallet Adapter
 * bridges that gap: the page asks the OS to open a wallet over a loopback
 * websocket, the wallet authorises accounts, and `registerMwa` publishes those
 * accounts into the same Wallet Standard registry the rest of the app reads. The
 * connect button then behaves identically on a phone and a desktop.
 *
 * Scope, deliberately narrow:
 *
 *   - Android only. `registerMwa` gates on `/android/i.test(userAgent)` for the
 *     local association anyway, and the alternative it offers elsewhere is
 *     *remote* association, which routes the handshake through a reflector
 *     relay. That is an operator-run service with an uptime cost; until one is
 *     provisioned, iOS is served by the browse deep links in `wallet-browse.ts`
 *     instead. Passing no `nostrRelay` and no `remoteHostAuthority` keeps this
 *     build off any third-party relay.
 *   - Loaded lazily. The module pulls in `lit` and `qrcode` for the association
 *     UI, and no desktop visitor should pay for that.
 *   - Mainnet only. This application has no devnet or testnet mode, so the
 *     chain list offered to the wallet is a single entry.
 *   - Failure is quiet. A missing wallet, a refused association or a browser
 *     that blocks loopback access must leave the rest of the app usable; the
 *     caller falls back to the browse links.
 */

import { SOLANA_MAINNET_CHAIN } from '@solana/wallet-standard-chains';
import { MAINNET_CHAIN } from './wallet';

const APP_IDENTITY = {
  name: 'VYRO',
  // Not `window.location.origin`: this evaluated in the browser, but the value
  // is shown inside the wallet's own sheet, where a stable identity reads better
  // than whichever preview host happened to serve the page.
  uri: 'https://vyro-theta-taupe.vercel.app',
  // A wallet renders this in its approval sheet. Without it the sheet shows a
  // blank square. SVG needs no binary asset and stays crisp at any size.
  icon:
    'data:image/svg+xml;base64,' +
    btoa(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48">' +
        '<rect width="48" height="48" rx="11" fill="#06080b"/>' +
        '<path d="M12 15h6l6 13 6-13h6L26 34h-4z" fill="#39ff14"/>' +
        '</svg>',
    ),
} as const;

let registration: Promise<boolean> | null = null;

/**
 * Registers the Android wallet adapter once per page load.
 *
 * Returns whether a wallet was published to the registry. Resolves `false`
 * rather than rejecting: the call is an enhancement, and a visitor without a
 * wallet app should see the browse links, not an error.
 */
export function registerMobileWallets(): Promise<boolean> {
  registration ??= attemptRegistration();
  return registration;
}

async function attemptRegistration(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  // The adapter's association socket is `ws://localhost`, which a browser
  // permits only from a secure context.
  if (!window.isSecureContext) return false;
  if (!/android/i.test(navigator.userAgent)) return false;

  // The library compares against its own copy of the identifier; importing the
  // same package keeps that comparison exact rather than trusting two string
  // literals to stay in step.
  if (SOLANA_MAINNET_CHAIN !== MAINNET_CHAIN) return false;

  try {
    const { registerMwa } = await import('@solana-mobile/wallet-standard-mobile');
    // No `nostrRelay` and no `remoteHostAuthority`: both select remote
    // association, which needs a relay. Local association is the whole point.
    registerMwa({ appIdentity: APP_IDENTITY, chains: [MAINNET_CHAIN] });
    return true;
  } catch {
    // A blocked dynamic import, or a browser that rejects the adapter outright.
    return false;
  }
}

/** Test seam: lets a suite assert a single registration without module state. */
export function resetMobileWalletRegistrationForTests(): void {
  registration = null;
}
