# Wallet Connectivity

VYRO supports two ways to reach a Solana Mainnet wallet. They cover different
devices, and the wallet modal picks between them automatically.

| Device | Mechanism | Registry after load |
| --- | --- | --- |
| Desktop | Wallet Standard extension injects a provider | Populated |
| Android | Mobile Wallet Adapter, registered by `lib/wallet-mobile.ts` | Populated |
| iOS | Universal link into the wallet's in-app browser | Populated inside that browser |

## The problem this solves

On a phone, Phantom and Solflare are native apps. Safari and Chrome on iOS never
load an extension, so the Wallet Standard registry — which lives in the page — has
nothing to report no matter how many wallets the user has installed.

The original empty state told that user to "install a Wallet Standard wallet".
They already had one. The message sent them to install something twice and gave
no way out.

## Desktop

Nothing special. `lib/wallet.ts` reads `getWallets()` from `@wallet-standard/app`
and keeps only wallets that advertise `solana:mainnet` and expose
`standard:connect`. Extensions register themselves; `standard:register` events
update the list live, so installing an extension and returning to the tab is
enough.

## Android — Mobile Wallet Adapter

`registerMwa` from `@solana-mobile/wallet-standard-mobile` publishes an adapter
wallet into the same registry, so the connect button and the signing code paths
are identical to desktop. The page opens the wallet over a loopback websocket
(`ws://localhost`), which the browser permits because the page is a secure
context.

Constraints, each deliberate:

- **Android only.** The library offers two association modes. *Local* association
  is the loopback socket above and requires an Android user agent. *Remote*
  association routes the handshake through a reflector relay, which is a service
  an operator has to run and keep available. VYRO passes neither `nostrRelay`
  nor `remoteHostAuthority`, so remote association is never selected and the app
  does not depend on a third-party relay. iOS is covered by the deep links below
  instead.
- **Lazily imported.** The adapter pulls in `lit` and `qrcode` for its
  association sheet. Desktop visitors never download them.
- **Mainnet only.** The chain list handed to the wallet is exactly
  `[SOLANA_MAINNET_CHAIN]`. This build has no testnet mode.
- **Failure is quiet.** A refusal, a blocked dynamic import or a browser that
  denies loopback access resolves `false` and changes nothing else on the page.

Because the registry is populated asynchronously, the modal may briefly show the
empty state on Android. It re-renders when the wallet registers.

## iOS and any other phone — universal links

The wallet modal offers one button per wallet that reopens the current page
inside that wallet's in-app browser, where the wallet *does* inject a provider:

```
https://phantom.app/ul/browse/<url-encoded page url>?ref=<url-encoded origin>
https://solflare.com/ul/v1/browse/<url-encoded page url>?ref=<url-encoded origin>
```

Documented at
[docs.phantom.com — browse](https://docs.phantom.com/phantom-deeplinks/other-methods/browse)
and
[docs.solflare.com — browse](https://docs.solflare.com/solflare/technical/deeplinks/other-methods/browse).

Properties worth keeping:

- The link carries the **full page URL**, not the origin, so a user who was on
  `/token/<mint>` returns to `/token/<mint>`.
- If the app is not installed, the same link opens its store page. One button
  covers both cases, which is why there is no "install" branch to maintain.
- These are plain `<a href>` navigations. Nothing is fetched, so no CORS grant
  and no CSP exception is needed.
- `buildBrowseLink` refuses anything that is not `http(s)`, so a `javascript:` or
  `data:` URL can never be handed to a wallet.

## What this does not solve

- **A phone browser with neither wallet installed** still cannot connect. The
  deep links lead to the store pages; the user must install, then reopen the page
  from inside the wallet.
- **iOS without deep links reaching the app** — for example a mail client that
  strips universal links — has no fallback. There is no local association path on
  iOS.
- **Ownership is still unproven by connecting.** Both paths land on the same
  `solana:signMessage` challenge in `/v1/auth/challenge` → `/v1/auth/verify`.
  Connecting a wallet proves only that a wallet answered.

## Verifying a change

```bash
npm run test --workspace @vyro/web     # lib/wallet-browse.test.ts
./node_modules/.bin/tsc --noEmit -p apps/web
npm run lint --workspace @vyro/web
npm run build --workspace @vyro/web     # the adapter must still code-split
```

The tests assert the two documented URL shapes byte for byte, that a full path
and query survive the round trip, and that non-http targets are refused. They do
not prove that a wallet app accepts the link — that needs a real phone.
