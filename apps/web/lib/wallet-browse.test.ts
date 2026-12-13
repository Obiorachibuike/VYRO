import { describe, expect, it } from 'vitest';
import { buildBrowseLink, detectMobile, PHANTOM_BROWSE, SOLFLARE_BROWSE, mobileWalletLinks, isAndroid } from './wallet-browse';

/**
 * These encode the reported symptom: a phone with Phantom installed still shows
 * "No compatible wallet detected", because no native app can inject a provider
 * into Safari or Chrome the way a desktop extension does. The browse links are
 * the only way out of that dead end.
 */
describe('buildBrowseLink', () => {
  it('matches the documented Phantom shape', () => {
    // https://docs.phantom.com/phantom-deeplinks/other-methods/browse
    const link = buildBrowseLink(PHANTOM_BROWSE, { target: 'https://vyro.app/trade?side=buy', referrer: 'https://vyro.app' });
    expect(link).toBe('https://phantom.app/ul/browse/https%3A%2F%2Fvyro.app%2Ftrade%3Fside%3Dbuy?ref=https%3A%2F%2Fvyro.app');
  });

  it('matches the documented Solflare shape', () => {
    // https://docs.solflare.com/solflare/technical/deeplinks/other-methods/browse
    const link = buildBrowseLink(SOLFLARE_BROWSE, { target: 'https://vyro.app/', referrer: 'https://vyro.app' });
    expect(link).toBe('https://solflare.com/ul/v1/browse/https%3A%2F%2Fvyro.app%2F?ref=https%3A%2F%2Fvyro.app');
  });

  it('keeps the page path and query so the user returns to the same screen', () => {
    const link = buildBrowseLink(PHANTOM_BROWSE, { target: 'https://vyro.app/token/So111?ref=1', referrer: 'https://vyro.app' });
    const target = decodeURIComponent(link!.split('/browse/')[1].split('?ref=')[0]);
    expect(target).toBe('https://vyro.app/token/So111?ref=1');
  });

  it('encodes a query string that itself contains an encoded URL', () => {
    const link = buildBrowseLink(SOLFLARE_BROWSE, { target: 'https://vyro.app/x?next=https%3A%2F%2Fa.b', referrer: 'https://vyro.app' });
    expect(link).toContain('next%3Dhttps%253A%252F%252Fa.b');
  });

  it.each(['not a url', 'javascript:alert(1)', 'data:text/html,hi', ''])('refuses to hand off %s', target => {
    expect(buildBrowseLink(PHANTOM_BROWSE, { target, referrer: 'https://vyro.app' })).toBeNull();
  });
});

describe('mobileWalletLinks', () => {
  const location = { href: 'https://vyro.app/trade', origin: 'https://vyro.app' };

  it('offers nothing on desktop, where the registry already works', () => {
    expect(mobileWalletLinks(location, false)).toEqual([]);
  });

  it('offers one link per wallet on a phone', () => {
    const links = mobileWalletLinks(location, true);
    expect(links.map(link => link.id)).toEqual(['phantom', 'solflare']);
    expect(links.every(link => link.href === null || link.href.startsWith('https://'))).toBe(true);
  });

  it('carries the full page URL, not just the origin', () => {
    const links = mobileWalletLinks(location, true);
    expect(decodeURIComponent(links[0].href!)).toContain('https://vyro.app/trade');
  });
});

describe('detectMobile', () => {
  it.each([
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15', false],
    ['Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36', false],
    ['Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)', false],
  ])('treats %s as mobile', agent => {
    expect(detectMobile(agent, false)).toBe(true);
  });

  it('treats a desktop agent with a coarse pointer as mobile', () => {
    // Some Android browsers rewrite the agent to look like desktop Chrome.
    expect(detectMobile('Mozilla/5.0 (X11; Linux x86_64) Chrome/120', true)).toBe(true);
  });

  it('keeps desktop with a fine pointer on the registry path', () => {
    expect(detectMobile('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', false)).toBe(false);
  });
});

describe('isAndroid', () => {
  it('identifies Android, where MWA already provides a wallet', () => {
    expect(isAndroid('Mozilla/5.0 (Linux; Android 14; Pixel 8)')).toBe(true);
    expect(isAndroid('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)')).toBe(false);
  });
});
