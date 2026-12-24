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
| Closing prices, charts and facts for about 3,200 US stocks and ETFs, usually one or two trading days old | [defeatbeta/yahoo-finance-data](https://huggingface.co/datasets/defeatbeta/yahoo-finance-data) (ODC-By) | None |
| Live US stock and ETF prices (optional) | [Finnhub](https://finnhub.io/register) | Free |
| Up-to-date stock charts, one-day charts and more ETFs (optional) | [Twelve Data](https://twelvedata.com/register) | Free |

A GitHub workflow checks for new closing prices three times a day and publishes them to the `market-data` branch, which the app reads. Some ETFs are not in that source, including VXUS, BND, VTI, VOO and QQQ. Those need a key.

Paste keys into the app's Settings. Never put one in this repository.

Prices refresh when the app opens, when a connection returns, and every minute while it is on screen. Stocks rest while the market is closed. iOS does not let a web app refresh while it is closed, so price targets are only checked when it is open.

## Holdings

Value, gain, profit on sales and dividends all follow from the buys and sales you enter. Cost is the average of what you still hold. Splits and dividends count from the purchase date. The comparison with the S&P 500 puts the same money into an index fund on the same days, and appears once every trade has a date and a price.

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

A GitHub workflow gathers headlines and links every half hour from newspapers, Google News, broadcasters' video pages, Hacker News, Stocktwits, the Federal Reserve and the SEC. It publishes them to the `news-data` branch, which the app reads. The list of sources is at the top of `tools/publish_news.mjs`. With a Finnhub key, the app also asks Finnhub for news about your stocks. Your list is never published.

## Your data

Symbols, amounts, keys and saved prices stay on the device. Removing the app deletes them, so use *Settings → Save a backup*. Backups include settings and leave the keys out. The app reminds you monthly if something changed.

## Working on it

There is no build step or dependency. Serve the folder with any web server.

| File | Job |
|---|---|
| `js/app.js` | Start-up and moving between screens |
| `js/portfolio.js`, `js/watchlist.js`, `js/forecast.js`, `js/stories.js`, `js/settings.js` | The five screens |
| `js/stock.js`, `js/sheet.js` | The page for one stock, the Add page, and the panel they slide up in |
| `js/core.js` | What the screens share |
| `js/trades.js` | Shares, cost and profit worked out from buys and sales |
| `js/store.js` | Saved data and backups |
| `js/providers.js` | Price sources |
| `js/sync.js` | When to refresh, and what to do when it fails |
| `js/market.js` | Trading hours and holidays |
| `js/daily.js`, `js/backfill.js` | Daily price files, and collecting past prices for charts |
| `js/chart.js`, `js/math.js` | Charts and sums |
| `js/outlook.js`, `js/outlook-model.js` | Estimates and the trained numbers behind them |
| `js/news.js` | Headlines |
| `js/motion.js`, `js/updates.js` | Movement, and noticing new versions |
| `tools/publish_market.py`, `tools/publish_news.mjs` | What the two workflows run |
| `sw.js` | Keeps the app on the device |

After changing an app file, run `node tools/stamp.mjs`. Without it, installed copies keep the old version. `npm test` checks this and runs the unit tests. `npm run test:offline` runs the app in a browser through losing and regaining its connection (needs Playwright).
