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
| Stock charts and outlook (optional) | [Twelve Data](https://twelvedata.com/register) | Free |

Paste keys into the app's Settings. Never put one in this repository.

Prices refresh when the app opens, when a connection returns, and every minute while it is on screen. iOS does not let a web app refresh while it is closed.

## What it comes with

A new install follows three broad funds, the ten largest US companies, the largest company in each sector those miss, and the two largest coins. Sizes are from December 21, 2026. It is a varied starting point chosen by size, not a forecast.

News starts with 15 outlets switched on: the ones known for their own reporting, plus the Federal Reserve and the SEC. *Settings → News* has the rest.

## Outlook

Each symbol gets an estimated chance of ending higher, chances of a 10% or 20% fall, and a likely range. It is worked out on the device, so it works offline.

It comes from a statistical model trained on daily prices back to 1997. It was tested year by year from 2006 to 2026, on 1,051,000 one-month cases for stocks, always using only what was known at the time.

- **Direction is barely predictable.** Simple and more complex models were tried, and none clearly beat quoting the average. The chance of a rise therefore stays near the usual rate.
- **Risk is predictable.** Among the riskiest tenth of stocks, it expected 30% to be down 10% or more after three months, and 31% were.
- **Crypto gets one month only.** Longer forecasts failed testing and are left out.
- Companies that failed are mostly missing from the source data, so real risk is somewhat higher.

These are estimates, not financial advice. `tools/train_outlook.py` holds the method and retrains it. Stock prices for training: [defeatbeta/yahoo-finance-data](https://huggingface.co/datasets/defeatbeta/yahoo-finance-data) (ODC-By). Crypto prices: Coinbase.

## News

A GitHub workflow gathers headlines and links every half hour from newspapers, Google News, YouTube channels, Hacker News, Stocktwits, the Federal Reserve and the SEC. It publishes them to the `news-data` branch, which the app reads. The list of sources is at the top of `tools/publish_news.mjs`. With a Finnhub key, the app also asks Finnhub for news about your stocks. Your list is never published.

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
| `js/outlook.js`, `js/outlook-model.js` | Estimates and the trained numbers behind them |
| `js/news.js` | Headlines |
| `sw.js` | Keeps the app on the device |

After changing an app file, run `node tools/stamp.mjs`. Without it, installed copies keep the old version. `npm test` checks this and runs the unit tests. `npm run test:offline` runs the app in a browser through losing and regaining its connection (needs Playwright).
