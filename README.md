# Portfolio

A personal stock and crypto tracker for the Home Screen. It opens without a connection, showing the last prices it saved, and refreshes as soon as a connection returns.

## Install on an iPhone or iPad

1. Open the app's address in Safari (the `github.io` one, not this repository page).
2. Tap Share, then *Add to Home Screen*. Leave *Open as Web App* on.
3. Open it once from the Home Screen while connected, so it can save itself.

Add your keys and holdings in the Home Screen app. It keeps its data apart from Safari's.

## Prices

| What | Source | Key |
|---|---|---|
| Crypto prices and charts | Coinbase | None |
| US stock and ETF prices | [Finnhub](https://finnhub.io/register) | Free |
| Stock charts (optional) | [Twelve Data](https://twelvedata.com/register) | Free |

Paste keys into the app's Settings. Never put one in this repository.

Prices refresh when the app opens, when a connection returns, and every minute while it is on screen. iOS does not let a web app refresh while it is closed.

## Your data

Symbols, amounts, keys and saved prices stay on the device. Removing the app deletes them, so use *Settings → Save a backup*. Backups leave the keys out.

## Working on it

There is no build step or dependency. Serve the folder with any web server.

| File | Job |
|---|---|
| `js/app.js` | Screens |
| `js/store.js` | Saved data and backups |
| `js/providers.js` | Price sources |
| `js/sync.js` | When to refresh, and what to do when it fails |
| `js/backfill.js` | Collects past prices for charts |
| `js/chart.js`, `js/math.js` | Charts and sums |
| `sw.js` | Keeps the app on the device |

After changing an app file, run `node tools/stamp.mjs`. Without it, installed copies keep the old version. `npm test` checks this and runs the unit tests. `npm run test:offline` runs the app in a browser through losing and regaining its connection (needs Playwright).
