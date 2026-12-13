/**
 * Opening this page inside a mobile wallet's in-app browser.
 *
 * On a phone the Wallet Standard registry is nearly always empty, and that is
 * not a misconfiguration: Phantom, Solflare and the rest are native apps, and
 * Safari or Chrome on iOS never inject an extension into the page. The registry
 * therefore has nothing to report however many wallets the user has installed.
 * Telling that visitor to "install a Wallet Standard wallet" sends them to
 * install something they already have.
 *
 * The recovery is a universal link. Each wallet exposes a "browse" deep link
 * that opens the given URL inside its own in-app browser, where the wallet
 * *does* inject a provider and the same page finds it in the registry. If the
 * app is not installed the same link lands on the app's store page, so one
 * button covers both cases.
 *
 * These are ordinary same-tab navigations, not fetches, so availability needs no
 * CORS grant:
 *
 *   https://phantom.app/ul/browse/<url-encoded target>?ref=<url-encoded origin>
 *   https://solflare.com/ul/v1/browse/<url-encoded target>?ref=<url-encoded origin>
 *
 * Android is deliberately excluded. There, Mobile Wallet Adapter associates the
 * page to an installed wallet over a loopback websocket, so `registerMwa` in
 * `wallet-mobile.ts` already adds a wallet to the registry and the normal
 * connect flow works. Offering deep links there would duplicate the list.
 */

export type MobileWalletLink = {
  /** Stable id, used as the React key. */
  id: string;
  /** Wallet name as the user knows it. */
  name: string;
  /** Absolute universal link, or null when the current URL is untrustworthy. */
  href: string | null;
  /** Plain-language note shown under the name. */
  hint: string;
};

export const PHANTOM_BROWSE = 'https://phantom.app/ul/browse';
export const SOLFLARE_BROWSE = 'https://solflare.com/ul/v1/browse';

type BuildOptions = {
  /** Page to reopen inside the wallet. */
  target: string;
  /** The requesting app's origin, sent as `ref`. */
  referrer: string;
};

/**
 * Round-trips through `URL` so a malformed absolute URL yields null rather than
 * an exception in a render, and so the wallet receives a fully encoded path.
 */
export function buildBrowseLink(base: string, { target, referrer }: BuildOptions): string | null {
  let parsed: URL;
  try {
    parsed = new URL(target);
  } catch {
    return null;
  }
  // A wallet opening a page with no scheme, or a script URL, is not a hand-off.
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  return `${base}/${encodeURIComponent(parsed.toString())}?ref=${encodeURIComponent(referrer)}`;
}

/**
 * The links to offer on a phone. Returns an empty list on desktop, where the
 * registry works and these would be noise.
 */
export function mobileWalletLinks(location: { href: string; origin: string }, isMobile: boolean): MobileWalletLink[] {
  if (!isMobile) return [];
  const options: BuildOptions = { target: location.href, referrer: location.origin };
  return [
    { id: 'phantom', name: 'Phantom', href: buildBrowseLink(PHANTOM_BROWSE, options), hint: 'Opens this page inside Phantom' },
    { id: 'solflare', name: 'Solflare', href: buildBrowseLink(SOLFLARE_BROWSE, options), hint: 'Opens this page inside Solflare' },
  ];
}

/**
 * True for a handheld browser. `pointer: coarse` catches touch-first phones and
 * tablets even when the user agent has been rewritten to look like a desktop,
 * which some Android browsers do; the agent test then covers the rest.
 */
export function detectMobile(userAgent: string, coarsePointer: boolean): boolean {
  if (coarsePointer) return true;
  return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(userAgent);
}

/** Android has a working Mobile Wallet Adapter path, so it needs no hand-off. */
export function isAndroid(userAgent: string): boolean {
  return /Android/i.test(userAgent);
}
