# Portfolio

A personal stock and crypto tracker for desktop and mobile browsers. It opens without a connection, showing the last prices it saved, and refreshes as soon as a connection returns.

## Using this release

- **[Trade](#practice-trading)** opens live paper trading and historical replay with a separate practice balance.

- **Portfolio → Performance, cash & goals** opens period returns, drawdown, dividend and sale reports, FIFO, LIFO and highest-cost lot comparisons, benchmark risk statistics, cash transfers, a rebalancing preview, a purchase simulator, a savings goal calculator and inflation-adjusted retirement scenarios. Each report uses the current portfolio only. Complete trade dates and coverage are required for historical performance.
- **Portfolio → Your position** shows holding, sector or asset type weights as bars or a treemap. Unpriced holdings are excluded. Sale previews do not change recorded activity.
- **Open a stock → Tax hub** shows dated open lots, past sales by year and dividend scenarios. Enter federal short-term and long-term rates, then optionally save them for this portfolio. Change the proposed sale date or price to compare outcomes. Each lot estimates a sale on its own. The combined estimate offsets losses within the displayed selection. The hub uses assigned lots and FIFO for other sales, includes recorded fees and adjusts for splits. It flags potential wash sales without adjusting basis. It does not include other investments, loss carryovers, state taxes or surtaxes. Confirm dividend classifications and basis with your broker.
- **Settings → Dashboard** controls the launch screen and section visibility. On supported devices, optional chart vibrations pause when reduced motion is enabled.
- **Portfolio → Hide amounts** cycles through full masking, percentages with quantities, and visible amounts. Quantities and public quotes can reveal financial values. A reveal inside a detail panel applies to that panel. Settings can start each session masked, hide quantities in percentage view and cover open screens when you switch away.
- **Settings → Portfolios** creates separate local portfolios. Each has separate keys, transactions, saved screens, news and backups. Return to Main from the same menu. These profiles share a browser origin and are not an access-control boundary.
- **Settings → Portfolio report → Export PDF** saves the current portfolio's full history on this device. On iPhone, choose **Save to Files** in the share sheet. The PDF uses saved prices, dates each quote, and includes open and closed positions, gains, cash transfers, fees, dividends, splits and conversions. The gain chart uses available price history. The file shows all amounts without a password, even if the app hides them. It leaves out notes, keys, watchlist-only symbols and the trading simulator. Use Backup to create a file you can restore.
- **Settings → Backup** exports an ordinary JSON file or a password-protected file. Protected files use Web Crypto with PBKDF2-SHA256 and AES-256-GCM. Keep the password elsewhere. Keys are excluded. A restore saves a local recovery copy first. Optional daily copies keep up to five days of edits. Ordinary portfolios and their recovery copies are unencrypted. Save a separate backup before uninstalling.
- **Import trade CSV** accepts the exact header below, one unquoted USD transaction per row in execution order. Use ISO dates. For dividend, enter dollars in quantity and leave price and fee empty. Dated Activity exports and Robinhood nine-column activity files filtered to USD equity Buy and Sell records are also supported. Confirm execution order and inferred fees before relying on imported balances. Import checks the whole file and rejects likely duplicates. With amounts visible, review the net cash flow before accepting. The preview covers only the imported rows.

```csv
date,symbol,asset,action,quantity,price,fee
```

**Settings → Backup → Update from Robinhood** accepts overlapping nine-column CSV reports for one account. Keep only USD equity Buy, Sell, CDIV and filled DRIP records, including matching payments within seven days. Keep same-day trades in execution order. The app checks the report locally, skips matching saved activity and previews new entries before saving. Identical fills within a file and ambiguous fee matches stop the update. The file has no unique fill IDs. Compare totals with the statement, especially for separate identical trades or corrections. This workflow does not sign in to Robinhood, detect deletions or synchronize automatically.

Schwab USD equity files use the following header and US dates. Include only Buy, Sell, Cash Dividend, Qualified Dividend, Reinvest Dividend and Reinvest Shares. Keep same-day transactions in execution order. Each reinvestment requires one matching payment within seven days. Check the amounts against your statement before confirming.

```csv
Date,Action,Symbol,Description,Quantity,Price,Fees & Comm,Amount
```

- **Capital gains tax estimate → Review sold lots** breaks sales down by purchase lot for the selected year. It uses assigned lots or FIFO and keeps the ticker and share units at sale. Exported CSVs contain private amounts. Verify basis and wash-sale adjustments with broker documents before filing.
- **Watchlist → Price alerts** includes trailing floors based on observed prices. Watchlist also offers bulk pinning and grouping, plus an equal-weight heatmap. Alerts are checked while open. Recorded daily extremes can establish some crossings but cannot reconstruct the exact time.
- **Charts** support date windows, expanded view, price bars, candlesticks where available, a percentage axis, trade and split markers, and on individual securities, moving averages, Bollinger Bands (20 closes, two population standard deviations), logarithmic scaling, RSI, MACD, volume, earnings and ex-dividend markers and up to three comparisons. Use Dates → Measure to connect two available closes and see the change over that window. Approximate VWAP weights typical bar prices by volume starting at the left edge of the window. Each period uses one available sample. Zooming into sparse historical data does not create new observations.
- **Screener** supports saved screens, a sector heatmap and liquidity, event, annual revenue growth, profitability and risk filters. Look for Financials & SEC filings in stock details when covered. Follow a rumor to review possible updates under News. A shared company and topic can still connect unrelated stories. Outlet counts do not establish independent confirmation. Headline tone does not predict a trade outcome.
- **Outlook** uses completed aligned dates. The refreshed model uses trailing liquidity selection. The app withholds the annual fund estimate because its intended 80% range covered only about 34% of outcomes in the weakest test year.

## Desktop Chrome and Safari

Open [Portfolio](https://azayfman.github.io/portfolio/) in a current browser. The layout follows the window width. At 800 pixels the navigation moves to the top. Wider windows put position details next to the chart and show a separate column for market updates, trading orders or bot decisions.

- Press **/** or click the magnifying glass to find a saved symbol by ticker or name. Press **Enter** for the first match or use the up and down arrows to select one. When the stock heading has focus, the left and right arrows switch symbols.
- On a Trade chart, right-click a price to see order choices. You can also focus the chart, choose a bar with the arrow keys and press **Enter** to use its closing price. Opening these choices never submits an order.
- Hold **Ctrl** or **⌘** and scroll over a chart to zoom around the pointer. Scroll sideways to pan while zoomed. Normal vertical scrolling still moves the page.

Portfolios stay in the browser profile that created them. To move data between a phone, Chrome or Safari, use a protected backup under **Settings → Backup**. Review the destination portfolio before restoring. A PDF is for reading and cannot restore the portfolio.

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

## Practice trading

Open **Trade** to trade with a separate local balance. Live and Replay have independent books. This simulator cannot place broker orders, transfer money or change recorded portfolio holdings. Each profile stores trading accounts on this device. Encrypted profiles include them in the encrypted device record. Portfolio backup files exclude trading data. Download the journal CSV before resetting. Resets retain up to 50 session summaries per account.

1. Start with $10,000 and 1× buying power or open **Trade → Settings** to set your own capital, challenge, leverage up to 10× and maintenance margin. **Account** creates or switches between named trading accounts. After trading, reset the book to change its starting balance or challenge.
2. Tap the ticker to select a market. Live uses Coinbase USD pairs without a key. Add a Finnhub key in **Settings → Live stock prices** for US stocks and ETFs. A Twelve Data key can supply earlier minute bars. Without one, stock charts build from incoming trades.
3. Buy opens or adds to a long. Sell reduces a long. Short opens or adds to a short, and Cover reduces it. Close the opposite side before reversing. Choose quantity or approximate dollars. Set a default amount, up to five dollar presets, a compact order form and a price-change threshold in **Ticket & shortcuts**. **Max** leaves 5% of available power unused by default. The preview estimates costs, leverage, remaining power, margin cushion and exposure to a 1% price move. Other positions stay fixed for the margin estimate.
4. The shortcuts below Buy and Sell open a ticket in both the trading window and the expanded chart. **Buy limit** caps the purchase price. **Sell limit** sets a minimum sale price and can take profit on part or all of a position. **Stop market** triggers a purchase at or above a stop. With a long position, **Stop loss** triggers a market sale at or below the stop. A gap can move the fill past the stop. Shorts use the opposite direction. These shortcuts keep their review step when **One-tap** is enabled for market buys and sells. Pending entries reserve buying power. You can edit a resting limit or stop before activation or a partial fill. A failed replacement preserves the original. A book can have positions or pending orders in up to ten symbols.
5. Choose **Bracket** before entering a position or choose **Bracket** under **Linked exits** in a Buy or Short ticket. A market, limit or stop entry activates the linked exits on its first fill. For an existing position, tap **OCO** (one cancels the other). The first exit to fill closes the full remaining position and cancels the other exit. A live crypto take-profit requires a trade through the target. Stock and replay targets account for the modeled spread and slippage. The stop loss or trailing stop exits at market. A new linked plan replaces the existing one for the symbol. Use **Open orders → Manage** to change or remove the exits, or drag the stop and target on the chart and confirm the change. Quick close cancels all orders for that symbol. **Close all** requires a tradable price for each position. Confirmations for single-position quick closes are on by default. Optional keyboard controls use B for Buy, S for Sell, Shift+S for Short, C for Cover and X for quick close.
6. Tap **Equity** to review margin, reserved power, cash and overnight charges. **Equity history** shows recent marks. **Results** includes daily returns, streaks, trade sizing comparisons, favorable and adverse moves, recurring losses, costs and exit reviews. **Journal** records quote, submit and fill times. Edit notes, emotions and reflections there. Strategy and win-count challenges use completed positions from opening to flat, so partial exits count together.
7. Expand the chart, zoom, scrub and choose lines or candles. **Hold a price** in the plot for half a second to choose a limit or stop order in Live or Replay. Height selects the price. Moving more than five screen pixels, even if you move back, or adding another finger cancels the hold until you lift. With the chart focused, press Enter for the selected close. Check the ticket before placing it. One-tap settings do not bypass review for these orders. Live 5, 15 and 30 second bars use observed trades. The one- and five-minute intervals can also include loaded history. Chart settings include moving averages, bands, volume, VWAP and trade markers. Minute signals use completed bars. **Market movers** follows up to 16 symbols per page and compares observed prices and volume within the last five minutes. Missing bars can shorten that window. Crypto depth displays the first five prices on each side of the live Coinbase Level 2 book. Stock depth depends on actual bid and ask data.
8. Set one-time price alerts and optional sounds. Check the headline timestamps and source links. Rumor tags reflect headline wording and cannot verify claims. Label entries Rumor or News to compare their outcomes in Results.

### Trading history PDFs

Open **Trade → Settings → Trading history PDFs** and choose **Export my trades PDF** or **Export bot trades PDF**. The same exports are available under **Results → Journal** for your trades and **Artificial → Performance** for the bot. On a phone choose Save to Files in the share sheet. Each file displays unmasked values without a password. It stays on your device unless you share it.

The personal report covers all trading accounts in the current portfolio. Finish blind replays to include them. Resets and replaced replays now retain fill details. Sessions archived by older versions have summaries only. The bot report covers its live account and historical runs you watch from this release onward. Each run is saved on fills and completion, including completed days without trades. The four-day comparisons and reference studies are excluded. Historical replays each start with their own cash balance. Net P&L is added separately by mode and includes open marks and financing.

Both reports include available executions, fees, closed trades, open positions and pending orders at the time of each snapshot. Canceled or expired orders without executions have no fill history. Private journal notes and reflections stay out of PDFs. Use the Journal CSV for current-book notes. Trading history uses the device storage of the current profile. Keep periodic exports before clearing app data.

### Artificial

Open [Trade → Artificial](https://azayfman.github.io/portfolio/#artificial) to watch a rules-based US stock trader. The chart marks buys and sells. The panel below explains the latest decision. Expand **Decision log** for earlier decisions or **Strategy & risk** to see the stocks being monitored.

- **Live stocks** requires a Finnhub key and today's 9 AM list. Start during regular US hours to monitor up to 16 matches. Without matches the bot stays in cash. A Twelve Data key can warm up to five stocks with earlier bars. Otherwise the bot builds history from the feed. Late starts, missing prices and sparse live prints can change the signals.
- **Historical** includes four Marilux sessions for AAPL, AMD, AMZN, GOOGL, META, MSFT, NVDA and TSLA. Set playback to 1, 3, 10 or 30 minutes per second, pause or jump to the next fill. **Another trading day** uses your Twelve Data key and requires full coverage of all eight stocks. Each replay starts with $10,000 and leaves the live balance alone.
- **Performance** shows net results, fees and profitable trades. In Historical, switch entry rules or compare both over the four examples. These use a fixed stock basket, so they test the rules separately from morning stock selection. In Live, each rule shows its saved results, profitable months among months with trades, the largest decline in cumulative realized profit and the longest losing streak. After at least five closed trades with four wins, **Without four best wins** removes the four largest positive results. Other fills keep their original sizes and fees. Older trades appear under Previous rules.
- **Eligibility** requires 15 consecutive completed minutes with volume and at least 90% coverage since the first observation. Stocks need a price of at least $2, estimated turnover of $4 million in the last 15 minutes and a mean minute range no more than 2% of price.
- **Breakout** requires at least 65% of eligible stocks to be up since observation began. One eligible stock can qualify on its own. A candidate must gain over 1% since the first observed open and over 0.4% in 15 minutes, closing above both the prior 14 highs and the volume-weighted mean of observed minute closes. The bot ranks qualifying gains relative to the recent minute range.
- **Opening strength** runs only in replay at 10 AM ET. At least three eligible stocks must have opening half-hour history, 65% must be up and the leader must have gained over 1%.
- **Volume** and **Agreement** are replay experiments. Both begin with the Breakout checks. Volume requires the last completed minute to exceed 110% of the average volume in the preceding 14 minutes. Agreement requires two of three confirmations from the volume test, a mean gain above 1% among eligible names and all eligible names rising. The latter two can coincide with a single eligible name. For Volume and the Original exit plan in Agreement, the profit target equals one initial stop distance. Once a minute closes at least half that distance above entry, the stop rises to protect the entry cost and follows the close at 65% of the original distance. The stop never moves down.
- **Staged exits** are an optional experiment in Trade → Artificial → Historical → Performance. Choose Agreement, then Staged. Both plans use identical entries and share counts. For a $1 initial stop distance, a completed minute closing at least $0.30 above entry raises the stop to at least $0.10 below entry. From a $0.70 gain, protection follows the close by $0.65 with a floor covering modeled entry and exit costs. The target is $1.10 above entry. After 150 minutes, a completed minute closing at least $0.65 below entry queues a sale at the next available price. These amounts scale with the original stop distance. A raised stop never moves down or applies to an earlier price in the same candle.
- **Market filter** is optional under Historical → Performance → Agreement. Selecting Rising only switches to Staged exits. Choosing another exit plan turns the filter off. On the first otherwise executable trade, measure each replay stock’s change from its opening price at each of the last 15 completed minutes. At least five of the eight stocks need the opening bar, 90% of the session so far and all 15 recent bars. The latest median change must be at least +0.5% and its three-minute average must equal or exceed its 15-minute average. Otherwise sit out the day. This basket can move differently from a broad index. The filter cannot see the next candle or predict the close.
- **Retest** is an optional entry rule under Agreement → Rising only. When the three-minute average leads the 15-minute average by at least 0.10 percentage points, the bot gives the stock two completed minutes to close near the breakout price. With an original $1 stop distance it must close within $0.15. A qualifying close schedules a buy at the next eligible quote, between $0.30 below and $0.50 above the breakout price. It uses a $1.50 stop distance, the Staged ratios and the original dollar risk budget. A failed retest ends the day in cash. Slower advances use standard entries.
- **Replay execution** can delay orders by one or two minutes after the entry decision, including any retest, and add 0.05%, 0.10% or 0.15% slippage per market fill. Protective orders remain active. Both sides of Compare four days use the same assumptions. The separate study drops each version’s four largest winning trades in each period. Only the 2018–19 sample was held out of this round of research. Results include costs and do not establish consistent profitability.
- **Timed exits** use the same Agreement entries. With a $1 original stop distance, Timed targets $1.05, trails by $0.55 from a $0.55 gain, and tightens the stop to $0.80 below entry after two hours if the stop is still farther away. If the completed minute is already at or below that level the bot queues an exit on the next price. Choose Timed to compare with Original on the four examples.
- **Execution** checks the next eligible print within 15 seconds, or the next open in replay. The bot skips large gaps. The initial stop is the larger of 2.3% of the signal price or six average minute ranges. Breakout and Opening strength target twice that distance. After a completed minute closes a stop distance above entry, protection trails higher. Ambiguous replay candles use the less favorable outcome.
- **Risk** allows one trade per day, whole shares, long only, with no borrowing. Planned stop risk including costs is at most 0.5% of equity. Exposure is limited to 50% of cash and 2% of recent average minute volume. The daily loss threshold is 2%. The bot avoids new entries in the last 15 minutes and seeks to exit two minutes before the bell. Market fills model a 4 basis point spread, 1 basis point slippage per side and a 0.05% fee per side. Targets use a 0.02% fee. Gaps, halts and liquidity can cause larger losses.

Live bot trades are local to a separate $10,000 account per profile. They cannot place brokerage orders. Keep the screen open and connected. Stopping or leaving Artificial cancels pending entries and requests an exit at a fresh price. Backgrounding interrupts the feed. The app checks available minute bars on return, so some exits can be late or missed. Start live monitoring again each trading day. The sample sessions were used during development and do not establish profitability.

The four-day comparison reports average net results and holding times for winning and losing trades separately. Changing the Agreement plan restarts replay. Staged produced smaller average losses and larger average winners in historical tests, but it also gave up many small wins. On September 2022 through September 2023 reconstructed morning lists, Original and Staged lost money on closed trades after excluding each plan’s four best outcomes. Timed retained $41.38 in that check, but was designed after that period had been examined. One position had no closing price. In the separate July 2021 through August 2022 follow-up, all plans lost money on the same 158 completed trades. After dropping each plan’s four largest wins the losses were $445.10 for Original, $324.14 for Staged and $648.47 for Timed. The comparison sets aside two dates with missing exits. The reconstructed lists use later stock listings, estimated premarket activity and incomplete minute data. Keep the Original plan as the reference. Live uses Breakout.

#### Offline comparisons

For example, `node tools/artificial_benchmark.mjs --rule=retest --lag=1 --extra=5` compares with `--rule=filtered` at the same settings. The lag is in minutes (0–2), and extra slippage is in basis points. The older `--delay` flag is shorthand for `--lag=1`.

Run `node tools/artificial_benchmark.mjs` to replay the four examples as independent $10,000 days. Select a strategy with `--rule=breakout`, `--rule=opening`, `--rule=volume`, `--rule=agreement` (Original), `--rule=staged`, `--rule=timed`, `--rule=filtered` (Staged with Rising only) or `--rule=retest` (Rising only with conditional retests). The default is Breakout. In a filtered benchmark, include the eight reference tickers in the tape object alongside premarket picks. Only picks can enter trades unless you select `--fixed`. The output marks market vetoes with `skipped`. Use `--opening` as a shortcut for Opening strength, `--extra=5` to add five basis points of slippage per market fill or `--delay` to move the entry window a minute later for a stress test. A delayed order still needs to pass the gap check. Live orders expire normally.

For other sessions, supply a local directory of `YYYY-MM-DD.json` files. Each file contains an array of the 09:30 ET Unix timestamp in milliseconds, an object mapping tickers to regular-session minute arrays, and a list of up to 16 tickers selected before the open. Use `[open, high, low, close, volume]` for a minute and `null` for each missing bar. Keep early closes and days without picks. Use `--fixed` for the eight replay stocks instead of the list. Filter dates with `--from=YYYY-MM-DD` and `--to=YYYY-MM-DD`. Output includes trade costs and missing minutes while exposed. An unclosed position leaves aggregate net unset. Add `--exitAfterGap` to request an exit at the first fresh price after a missing minute. Add `--carry` to carry cash across sessions. A carried run stops if a session ends with an unclosed position. Check the unresolved count and date coverage before comparing ending balances. The consistency figures use only completed trades. The drawdown field on a session tracks the worst intraday drawdown since that account started.

### 9 AM premarket report

Open [Trade → 9 AM report](https://azayfman.github.io/portfolio/#premarket) in Live mode. The same group appears under **Choose market** and in the **Market movers** list selector. Tap a row to load its chart. The group rolls over with each new report, including a day with zero matches. It leaves your personal list, orders and holdings alone.

The screener ranks US common stocks and ADRs by relative volume. Every match must meet all three conditions.

- **RVOL above 2×** compares premarket shares with the mean at the same time on the previous 20 US trading days. The row shows its cutoff and sample count. Each ticker needs at least three valid positive mornings and a current reading.
- **Liquidity** requires 500,000 premarket shares or a 10-day daily average of at least 5 million shares.
- **Range** requires daily ATR (14) of at least 2% of the last regular close. There is no upper limit.

At launch the publisher imports Robinhood extended-hours history. It sums the nine completed half-hour bars from 4:00 to 8:30 AM Eastern. The next bar ends at 9:00 and is still forming when the report is prepared. Incomplete and all-zero sessions are excluded. The publisher also saves TradingView snapshots at 8:56. Each morning it picks the source with more valid days for each stock before computing the ratio. Ties favor 8:56. Both sides of RVOL always come from the same source and time. Liquidity and ATR always use the TradingView screen at 8:56.

The report lists up to ten stocks awaiting history separately from confirmed matches. New or thinly traded stocks can need longer. These readings cannot establish institutional activity, predict price direction or ensure clean fills.

GitHub Actions captures a TradingView US stock screen on trading days. The public `premarket-data` branch retains the latest two reports and rolling volume counts. Trade checks automatically when open, including at 9 AM New York time, and when reopened. Scheduled jobs can run late and the source can be delayed. A missed sampling minute, stale feed, failed fetch or holiday leaves the prior dated group in place. The **Refresh** button checks for publication. It cannot substitute a later quote for a missed morning.

### Pattern guide

Switch on **Pattern guide** above the Trade chart. Your profile remembers this choice. It evaluates the selected symbol and interval in Live, Replay and fullscreen. It always uses the latest closed candles available at that point, even while you pan. Tap **Why** for the readings and rules. The guide requires at least 21 consecutive completed candles, uses up to 100 and skips the forming candle. It places no orders.

A bullish pattern requires the close above the 5-bar average, the 5 above the 20 and RSI (14) above 55. A bearish pattern requires the reverse ordering and RSI below 45. A break of the preceding 20 closing prices or the 10-bar price change must confirm the direction. An opposing engulfing candle vetoes the setup.

| Your position | Bullish | Mixed or neutral | Bearish |
|---|---|---|---|
| Flat | Buy | Wait | Wait |
| Long | Hold | Hold | Sell |
| Short | Buy to cover | Hold | Hold |

Wait also appears when trading is blocked or history is incomplete. **Historical confidence** shows how often the same setup succeeded for this instrument and candle interval. The setup matches trend ordering, RSI band, breakout, momentum and engulfing direction. Under **Why**, choose 1, 3, 5 or 10 bars (default 5). Each completed example enters at the next open, exits at the chosen close and skips overlapping outcomes. Gaps break the sequence. A directional match must earn a positive net return on that side. A mixed Hold tests your existing side. A neutral Wait succeeds if neither side profits. A bearish Wait while flat measures downside, even if shorting is disabled.

Both legs model market fills using the account's spread, slippage, impact, commission and taker fee. Size comes from the one-tap dollar preset when active or the ticket default. Historical books are unavailable. The sample count, costs, window and small-sample warning help interpret a past hit rate, which cannot predict the next move. Live history depends on coverage. Coinbase trades supply short crypto bars, while sub-minute stock history builds as ticks arrive. Replay uses only revealed candles.

### Live execution and fees

Trade uses the public Coinbase Advanced Trade WebSocket for crypto USD pairs. The `level2` channel supplies a full snapshot and incremental price sizes. The app also subscribes to `ticker`, `market_trades` and `heartbeats`. A sequence gap discards the affected connection’s books and requests fresh snapshots. The display batches market updates roughly every 150 ms. The matcher processes each fresh trade, including reversals during the same paint interval. This display interval does not guarantee exchange latency. The default maximum quote age is five seconds, adjustable from one to fifteen.

- **Crypto market orders** walk asks for buys and covers, bids for sells and shorts. Each price contributes its displayed size to the volume-weighted average fill price (VWAP). No synthetic spread or impact is added. The simulator reads the exchange book without changing its public liquidity. Insufficient or stale depth blocks a market submission. A triggered protective market exit waits for a fresh trade with sufficient depth.
- **Crypto limits** rest until a later trade prints strictly below a buy or cover limit, or above a sell or short limit. Fills use the limit price. Ticker messages, depth changes, reconnect snapshots and trades exactly at the limit cannot fill these orders. This also applies to linked take-profits. Stop-market triggers watch the last trade and execute against available depth.
- **Trade → Settings → Fees, spread & interest** defaults to 0.02% maker on limit fills and 0.05% taker on market fills. Choose a preset or edit the rates. Each fill pays on its full USD value, including leveraged exposure, plus any fixed fee. For example, opening and closing $10,000 at market costs $5 per side at the default rate. Existing cash and past fills are preserved.
- **Fills and Journal** show gross P&L, fees and net P&L per fill. An entry has zero gross P&L and negative net P&L equal to the entry fee. An exit’s realized P&L also deducts its proportional share of entry fees. The CSV records both measures. Overnight interest is tracked separately.
- **Maintenance** defaults to 0.5% of total absolute marked exposure. A saved legacy 25% default migrates to 0.5%. Higher custom settings remain available. Equity below maintenance cancels pending orders and triggers full liquidation across the account. Each liquidation pays an additional 0.5% of exit value on top of normal taker fees. A market without an eligible quote remains pending. Gaps can exhaust equity.

### Monitoring and recovery

Matching continues across app screens, during replay and across live accounts in the active profile. The app requests a screen wake lock while visible with open live positions. Device power settings, browser support and permission can prevent it. Keep the app visible and connected for live matching. GitHub Pages provides no background order service.

When hidden or offline, the app saves the active profile’s ledger and `lastActiveTime` together. On return or reopening, it checks held symbols against one-minute Coinbase candles or Twelve Data stock candles when a key is available. Recent Coinbase prints help trim boundary minutes. A single recovery pass estimates missed stops, take-profits and liquidations before live matching resumes. If both exits were touched, the stop takes priority. Recovery uses modeled costs because historical depth is unavailable. Journal entries identify estimated fills. Partial minutes can include prices outside the pause, missing coverage is flagged and a request timeout can leave gaps. Missed entries and alerts are never inferred from candles.

Regular US hours respect scheduled early closes. Opt in under **Account rules** for eligible stock limit orders from 4 a.m. Eastern through four hours after the regular close. This requires provider coverage. Linked stops and targets wait for regular hours. The Day trading challenge uses regular hours only. Crypto runs around the clock.

Stocks and ETFs use Finnhub trades with rate-limited quote fallback. Stocks and replay use bid or ask when available, otherwise half the configured spread per side, plus configured slippage and size impact. One basis point is 0.01%. Optional order delay waits for a later eligible print. A volume cap shares a fraction of reported size across orders and waits if size is missing. Protective and quick exits bypass delay and volume caps. Actual queue position, borrow availability, halts, dividends, corporate actions, taxes and broker-specific rules are outside this model.

Optional loss limits cover individual positions, the New York trading day and peak drawdown. Account-wide exits need an eligible price for each symbol. A profit goal tracks progress without forcing a sale. Cash-only, no-shorting and whole-share restrictions are optional.

Standard mode allows overnight positions. Loan and short charges accrue across New York calendar days. The Day trading challenge starts closing positions in the final minute of the regular session or before midnight UTC for crypto. A missed close fails the challenge and the position exits on the next eligible quote. The live SPY challenge needs fresh SPY prices.

### Replay

Choose a blind draw or a named session from 48 built-in one-minute stock and ETF sessions. Both work offline once the app has cached the release. These adjusted educational excerpts are credited to [Marilux, marilux.dev](https://marilux.dev/), from the [sample dataset and license](https://huggingface.co/datasets/marilux-data/us-stocks-1min-daily-bars-sample). The selection and encoding are documented in [tools/practice_samples.py](tools/practice_samples.py).

**Load by date** can request a completed regular US session from Twelve Data with a supported key, or the first four hours of a UTC day from Coinbase without a key. Availability varies. Incomplete sessions are rejected. Replay begins after 30 minutes and advances by one or five minutes, or continuously at 1×, 5×, 10× or 30× speed. Finish runs through the remaining bars and closes all positions. Blind mode conceals identity and date in the interface until the finish.

Replay handles the opening gap first. When the sequence can affect execution, it compares high-first and low-first paths through the candle and flags differing outcomes. The default chooses lower ending equity for that minute. Choose the higher-equity path in **Execution & liquidity** to explore the alternative. Neither path establishes how trades actually occurred. Exit reviews stop at the last revealed bar.

## Stock screener

Open **Screener** to compare US-listed stocks using a common daily close. The date and number of stocks appear at the top. The file updates with the market data workflow and can lag by a trading day or more, even with a live quote key. The first visit saves a copy for offline use when browser storage is available.

- Tap a market count to filter breakouts, unusual volume or possible rebounds. The counts always describe the whole scan.
- Search by company name, ticker, or several tickers separated by commas. Select a sector or *My watchlist* under *All sectors*. Tap a result to compare it with SPY, review risks or add it to your watchlist.
- Five historical checks each count once. A close above the previous 20 sessions' intraday highs, a gain on at least 1.5× prior 20-session average volume, a close above the 20-, 50- and 200-session averages in descending order, a positive 21-session return outperforming SPY, and 14-day Wilder RSI from 50 through 70. Ties favor higher average dollar volume.
- Rebounds and trailing EPS growth have separate filters. A rebound requires RSI below 30 during the previous five sessions, a recovery to at least 30, and positive one- and five-session returns. EPS growth needs comparable fiscal periods a year apart, a positive base and sufficiently recent US dollar earnings. Missing growth stays unavailable.
- The scan requires sector information, 200 closes aligned with SPY and recent high and volume data. It omits new listings and symbols without adequate history. Volatility describes the last 21 sessions. Scores are descriptive and have no tested probability of future gains.

The historical replay in `tools/validate_screen.py` uses the same five checks across 71 dates in 2021–2026. It takes the next close as entry and compares the following 21 sessions with SPY. The 71 five-check examples occurred on only 39 dates and averaged 1.89 percentage points behind SPY before costs. The current ticker universe introduces survivorship bias. No score guarantees an increase.

### Rumors and news

**Rumor outcomes** shows a rolling 90-day paper journal of detected events. It starts with a close after observation and follows the position until a matched update or five trading sessions, with SPY over the same period. Events resolved before entry are skipped. The first observed outlet may have repeated another report. These are simulated price moves and provide no verification of rumors or evidence of a profitable strategy.

Under **News → Saved → Check a source**, attach an HTTPS link to a separate filing or report and record whether it supports or contradicts a bookmarked claim. These personal checks are stored locally and included in backups. The screener also links to EDGAR and flags named citations and possible syndication. Check the issuer on the filing, including when a ticker has changed.

Open [Rumors](https://azayfman.github.io/portfolio/#screener-rumors) for stocks mentioned in unverified reports over the past week. The default order prioritizes open reports. You can also rank by publication time, distinct outlets or market metrics. Related headlines appear in publication order, newest first. The timeline compares the last available close before the earliest rumor in the feed with the latest close in the scan. It cannot attribute a price change to a story. Read linked sources before relying on a headline. Repeated coverage can come from one original report.

In **More filters & saved screens**, use **Event coverage** to find open rumors first seen within one or six hours. Timing starts at the earliest report available in the feed. Older coverage can be missing. Open a result to compare the original report with a possible response. In News, **Mark follow-ups read** leaves your saved reports in place. For a wider window, choose **New rumor in 24h without update** or **Announcement after rumor**. Follow-ups must be newer than the latest rumor in that thread. When available, the detail view separates the move before the follow-up from the session around it, alongside SPY. Headline matches and price changes cannot establish confirmation or causation.

The **News** screen also covers companies outside the daily stock universe. **Updates** highlights announcements, denials and abandoned deals. Matching uses headline wording, names and tickers. Reports can be delayed, missed, misclassified or unrelated. These categories have no effect on the five price checks or Outlook.

### Charts

Choose a time range, then pinch or use **+** and **−** to zoom. Slide the time window with the bar underneath and use **Fit** to reset. Drag across the graph or use arrow keys to inspect prices. Comparisons on line charts are opt-in. Opening a different stock clears the comparison.

Where open, high, low and close data are available, choose **Bars** or **Candles**. A stock's detailed history loads on demand and uses daily ranges for at least five years where available, then monthly ranges for older dates. Wider views group intervals and retain their highs and lows. Portfolio **Changes** bars show differences between sampled account values. Stock charts for **1D** use a Twelve Data key. Split markers show reported corporate actions on split-adjusted prices.

On watchlist price lines, **Draw** saves up to 20 strokes per symbol with the portfolio. Intraday and longer charts keep separate drawings. Screener drawings last for the session. **Undo** removes the most recent stroke. Switch Draw off to scrub. **Events** groups earnings, ex-dividend dates and available SEC filings that share a date. Intraday intervals depend on asset and provider. Extended hours require an eligible Twelve Data plan.

## Holdings

Use **+** to record a purchase, including for symbols already on your watchlist. To sell, open the holding and choose *Buys and sales → Add another → Sold*. Removing a symbol deletes its activity. A sale keeps the history, even after you sell the last share. Cash is a separate balance. Transfers adjust it directly. Trades and dividends require a separate cash adjustment.

- **Total spent on stocks & ETFs** counts every recorded purchase, including opening balances and closed positions. It excludes cash, crypto and dividends. Each symbol has a separate purchase total. After a sale, **After sales** subtracts sale proceeds and **Remaining cost basis** gives the cost of what you still own. Missing prices are flagged. A split changes units and average price while preserving total spend.
- **Gains & income** separates unrealized gains on investments you hold from realized gains on sales. Both default to average cost. Fees increase purchase cost or reduce proceeds. Same-day transactions keep their entered order. Verify older records as earlier app versions sorted buys first. Total gain includes recorded or estimated dividends. Missing prices and costs limit which totals are shown.
- **Daily change** includes net sales and fees from the latest stock session and current crypto day. Crypto dates represent UTC days. Watchlist price moves remain rolling 24-hour changes.
- **Activity** lists purchases, sales, dividends and reported splits while you held shares. Filter by year, symbol or type and export the matching entries as CSV. Purchases without a date appear under *Undated*. The export contains private transaction details. Use the JSON backup in Settings to restore the app.
- **Current mix** shows today's quantities at past prices, excluding cash. **Invested value** reconstructs dated positions at historical prices, excluding cash. **Gain history** shows cumulative dollar gains using actual trade dates, split-adjusted quantities, available prices and dividends. It needs dated, priced trades and enough history. Chart ranges change the time shown. The cumulative gain still counts from the first trade.
- **Against the S&P 500** uses the same purchases and sale proceeds in SPY at available historical prices. It excludes dividends on both sides. The comparison requires complete prices and dates, sufficient index history and enough hypothetical shares to cover sales.

Automatic dividends are estimates based on available ex-dividend dates and may be incomplete. By default a manual dividend replaces all estimates for that symbol. Select the matching ex-dividend date option on every manual payment to keep estimates on other dates. Use the ex-date, which can differ from the payment date. These calculations do not determine tax liability.

Period returns use an approximate time-weighted method with buys at the start and sales and dividends at the end of each interval. Money-weighted annual returns require at least a year and a conventional pattern of cash flows. Results exclude separate idle cash. Estimated dividends, sparse prices and missing corporate actions affect these figures. FIFO, LIFO and highest-cost-first comparisons illustrate remaining lots and realized gains. The comparisons do not change the ledger or establish a tax filing position.

For a completed sale open **Buys and sales → Sold → Choose purchase lots**. Use your broker's actual fill and lot confirmation. Enter quantities in sale-date units. The recorded allocation takes effect for this symbol, with FIFO for every unassigned sale including earlier ones. Removing the last allocation restores average cost. Dated entries, prices and correct split history are required. Only JSON backups preserve these assignments. Nothing is sent to a broker.

### Planning and reconciliation

In **Performance, cash & goals**, use **Benchmark & risk** to save initial weights totaling 100%. The basket holds fixed shares from the first shared close. Comparisons use 12–52 completed weeks with shared prices. **Rebalance holdings** saves target weights and previews changes when opened. Unassigned weight stays in cash.

**ETF holdings & overlap** reads a local CSV with the header `fund,symbol,weight_percent`. Supply one row per holding using issuer weights from a common date. The report combines direct and indirect positions, identifies the unassigned portion of each fund in aggregate and excludes crypto and cash. **Compare a broker statement** accepts `date,symbol,asset,quantity,basis_usd`. Browsers with file access can recheck an updated export without editing it. There is no brokerage login.

**Capital gains tax estimate** uses selected lots and FIFO for remaining sales. Enter short- and long-term rates. Wash sales, carryovers, brackets and other filing adjustments are excluded. In **Corporate actions**, use the spin-off or mixed merger worksheet to compare issuer terms with eligible holdings. Worksheets leave transactions untouched. Only simple whole-position, all-share conversions can be recorded directly.

## What it comes with

A new install follows three broad funds, the ten largest US companies, the largest company in each sector those miss, and the two largest coins. Sizes are from December 21, 2026. It is a varied starting point chosen by size, not a forecast.

News starts with 15 outlets switched on: the ones known for their own reporting, plus the Federal Reserve and the SEC. *Settings → News* has the rest.

## Outlook

The [walk-forward report](test/outlook-validation.json) records input fingerprints, model metrics and dependency versions for the December 28, 2026 stock snapshot. Run `python tools/train_outlook.py prices.parquet coins.json --audit report.json` to repeat evaluation without changing the app. Missing end prices are carried forward. This evaluation uses historical data and provides no independent forward validation.

A [separate historical holdout](js/holdout.js) tests the method on excluded symbols with weights fitted only to earlier outcomes. Reproduce it with `python tools/validate_outlook.py prices.parquet coins.json report.json` using the same snapshots and dependencies. Stocks use a fixed symbol hash split, with IWM and VTV reserved for funds, from 2019. Coins use a separate split from 2022. Starts are one horizon apart. The primary test excludes unavailable final prices. A stress case assigns those a total loss. Entirely missing issuers and common market exposure still limit conclusions. The deployed weights have not undergone independent forward validation.

For one-month stocks, probability error for a rise was 0.29% lower than the baseline over 95 start dates. This is a relative error reduction, not a gain or a trading edge. The one- and three-month fund risk estimates lost to their baselines in this small holdout.

On-device history compares the model’s one-month probability of a rise against its saved baseline using mean squared error (Brier score). It needs ten non-overlapping windows, counted separately per symbol. Lower scores are better.

With sufficient recent aligned price history, eligible symbols get an estimated chance of ending higher, chances of a 10% or 20% fall, and a likely range. It is worked out on the device, so it works offline.

It comes from a statistical model trained on daily prices back to 1997. It was tested year by year from 2006 to 2026, on 1,052,000 one-month cases for stocks, using a walk-forward test. Stock selection uses trailing liquidity at each observation. Overlapping samples are correlated, the fund sample contains eight funds, and the 20-coin sample has selection bias. The historical test can overstate predictive accuracy.

- **Direction is barely predictable.** Simple and more complex models were tried, and none clearly beat quoting the average. The chance of a rise therefore stays near the usual rate.
- **Risk estimates vary in reliability.** Among the riskiest tenth of stocks, it expected 31% to be down 10% or more after three months, and 33% were. The annual fund estimate is withheld because its 80% range covered only 34% in its weakest year.
- **Crypto gets one month only.** Longer forecasts failed testing and are left out.
- Companies that failed are mostly missing from the source data, so real risk is somewhat higher.

These are estimates, not financial advice. `tools/train_outlook.py` holds the method and retrains it. Stock prices for training: [defeatbeta/yahoo-finance-data](https://huggingface.co/datasets/defeatbeta/yahoo-finance-data) (ODC-By). Crypto prices: Coinbase.

## News

A GitHub workflow gathers headlines and links every half hour from newspapers, Google News, broadcasters' video pages, Hacker News, Stocktwits, the Federal Reserve and the SEC. It publishes them to the `news-data` branch, which the app reads. The list of sources is at the top of `tools/publish_news.mjs`. With a Finnhub key, the app also asks Finnhub for news about your stocks. Your list is never published.

## Your data

The portfolio is stored on the device. Price, search and news requests send symbols or queries to the relevant provider. Personal keys only go to their respective providers. Removing the app deletes them, so use *Settings → Backup → Save a backup*. Backups include settings and leave the keys out. The app reminds you monthly if something changed.

### Choose how to protect a portfolio

**Settings → Screen lock** adds a password prompt on launch and when returning from another app. Paste your password to unlock immediately, or type it and press Return. Encrypted portfolios use the same gesture. This is a screen cover. Someone with access to browser storage can remove it or read ordinary portfolios.

**Settings → Portfolios → New encrypted portfolio** creates an empty account. The app uses Web Crypto and Web Locks, a random salt, PBKDF2-SHA256 with 600,000 iterations, and AES-256-GCM. It encrypts holdings, provider keys, saved quotes, company facts, recovery copies, custom logos and alert history together. The portfolio name and identifier remain visible. Full chart history and transient feeds reload on each launch. The portfolio password also protects the screen on return. Losing the password can permanently lock you out.

1. To copy an existing portfolio, export a protected file from the original account first.
2. Create the encrypted portfolio. Open **Settings → Backup → Protected backup**, enter the file password once, and choose **Restore a backup**. Verify the holdings and cash and re-enter provider keys separately.
3. The original account and any earlier files remain where they were. Creating the encrypted copy leaves those records unchanged.
4. Wait for encrypted saves to finish before closing. On a conflict or storage error, export a fresh protected file before reloading. Use a single tab for encrypted edits.

All GitHub Pages apps under this hostname share a browser origin. Encryption protects saved data at rest. Code on the same origin and anyone using the unlocked app may access sensitive information. For isolation, deploy to a dedicated origin. Removing site data can erase local portfolios.

### Transfer between devices

On browsers with folder access, **Protected backup → Use a synced folder** can write encrypted snapshots to a folder already synchronized by your device. Use a separate folder per portfolio. Each manual save writes a new file and verifies the local copy by decrypting it. Check the sync provider for upload completion. On the other device choose the same folder and review the selected snapshot before restoring. Restore replaces the current portfolio after confirmation. Concurrent edits do not merge. On iPhone use a protected export and the Files app instead.

### Background notifications

On installed browsers with Periodic Background Sync, enable **Settings → Rumor notifications** to hear about new entries or follow-ups in the public journal. **Watchlist → Price alerts → Background closing alert** offers one separate US closing-price check per ordinary portfolio. It starts the following day and stops after a qualifying close or reported split. The local worker stores a ticker and threshold separately from the portfolio. Remove this alert directly, including if you remove the symbol. Encrypted portfolios omit this feature to avoid storing a target outside encryption.

The browser controls timing, can skip checks, and may delay delivery for days. The closing feed itself can lag. iPhone Safari lacks Periodic Background Sync. Regular alerts, including trailing targets, run while the app is open. No broker orders are placed.

### Research sources and usage

| Feature | Source and limits |
|---|---|
| Closing prices, corporate actions, statements and filing metadata | [DefeatBeta Yahoo Finance data](https://huggingface.co/datasets/defeatbeta/yahoo-finance-data) under [ODC-By 1.0](https://opendatacommons.org/licenses/by/1-0/). The publisher transforms and compresses these records. Retain database attribution when reusing published files. |
| Insider and shareholder research | Links to [SEC EDGAR](https://www.sec.gov/edgar/search/) use a matched issuer identifier. Form 4 can represent awards, tax withholding or sales. Schedules 13D and 13G cover large beneficial owners. These filings provide partial coverage. |
| 9 AM report | [TradingView US stocks](https://www.tradingview.com/markets/stocks-usa/market-movers-pre-market-active/) on Nasdaq, NYSE and NYSE American. The historical baseline uses [Robinhood extended-hours charts](https://robinhood.com/us/en/support/articles/using-charts/). Coverage varies by stock and source. |
| Stocks and ETFs | [Finnhub](https://finnhub.io/) for quotes, company news and on-demand analyst opinion. [Twelve Data](https://twelvedata.com/) for alternate quotes, intraday and extended sessions. Entitlements, listing coverage, delays and request limits vary by plan. |
| Options, institutional positions and short interest | Links open Nasdaq pages. Verify the listing and date. The app does not copy option chains or ownership tables. |
| Crypto | [Coinbase Exchange](https://docs.cdp.coinbase.com/exchange/) public USD market data. |
| News | The public feed retains titles, source names, timestamps and links, plus derived tags and event tracking. Publisher articles stay on their original sites. Keep source links and check each feed’s terms before redistributing metadata. |
| Logos and fonts | Custom logos come from local files that the user has permission to use. DM Sans ships with its [Open Font License](fonts/OFL.txt). |

Database attribution does not grant blanket rights to exchange data, publisher text, logos or API output. Confirm applicable terms before commercial use or redistribution. The app does not publish private provider responses to the shared feed.

## Working on it

There is no build step or dependency. Serve the folder with any web server.

| File | Job |
|---|---|
| `js/app.js` | Start-up and moving between screens |
| `js/portfolio.js`, `js/watchlist.js`, `js/forecast.js`, `js/stories.js`, `js/settings.js` | The main screens |
| `js/screener.js`, `js/signals.js` | Daily scan, filters and ranking from `market-data/s/_screen.json` |
| `js/practice-morning.js`, `js/premarket.js`, `tools/premarket.mjs`, `tools/premarket-history.mjs`, `tools/publish_premarket.mjs` | Trade report, sample validation and daily publication to `premarket-data` |
| `js/stock.js`, `js/sheet.js` | The page for one stock, the Add page, and the panel they slide up in |
| `js/core.js` | What the screens share |
| `js/trades.js`, `js/activity.js` | Trade accounting, activity filters and CSV export |
| `js/store.js`, `js/accounts.js`, `js/import.js`, `js/vault.js` | Local portfolios, recovery, CSV and protected files |
| `js/reports.js`, `js/insights.js` | Performance, cash and planning |
| `js/history.js`, `js/bars.js`, `js/chart-tools.js` | Chart history, candles and technical studies |
| `js/pulse.js`, `js/events.js` | Market overview and headline matching |
| `js/theme.js` | Early theme selection |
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

With DuckDB installed, run `python -m unittest discover -s test` to check the indicator calculations used by the market publisher.

The mobile suite includes Trade order and risk controls, US session boundaries, chart gestures, scanner, market depth, journal and reporting checks. Run the individual `test/practice-*.mjs` browser scripts for targeted checks.

CI runs the Node tests, the Python publisher tests with DuckDB 2.0.1, the offline integration suite in Chromium and mobile checks in Chromium and WebKit. After a push to main, CI uses `python tools/verify_release.py` to compare the deployed files with the repository. For local testing use Node 24, Python 3.12, and Playwright with its Chromium browser installed. See `.github/workflows/check.yml` for the installation commands.

Run `python tools/check_feeds.py` to check publication times, outlet failures and agreement between SPY and the screener. For an incident, `python tools/rollback_plan.py <known-good-commit-hash>` prints a review plan without modifying files. Review account storage and new record fields, particularly encrypted portfolios, before any rollback. Retest on a separate branch and verify the eventual deployment with `python tools/verify_release.py`.

### Checking cash and reinvestments

In **Portfolio → Performance, cash & goals → Reconcile cash**, enter a statement balance before your chosen first day. Preview includes recorded transfers, dated purchases, net sales and manual dividends through today. Confirm to replace cash. Repeat after edits. Undated opening positions and estimated payouts are excluded. Check payment dates if using ex-dates.

When adding a stock dividend, **Reinvest full dividend** records a separate fractional purchase on the actual fill date. Enter the net payout and shares received. For partial reinvestments, enter both transactions separately. Edits and deletions affect each entry individually.

### Checking a rumor against the market

Use **Screener → Rumors → More filters & saved screens** for open reports first seen within one or six hours. The first report means the earliest available in current coverage. A headline must name the company or ticker to start a company event. A tag alone can still appear in News. Open **Source breakdown** to inspect grouping by publisher, wording, links and attributed reporting. Shared links with different tracking codes count once. Separate groups can still share a source. These checks do not establish credibility or confirm a rumor.

**News → Archive** searches up to 180 days of collected headlines, capped at the latest 6,000. It fills over time. The separate paper journal covers 90 days. **Historical rumor test** skips updates through the proposed entry date because publication times are unavailable. It compares the same entries under both exit rules, including timeouts. SPY is gross of costs. Change costs per side to see the impact on the stock trades. Rebuild with `python tools/replay_rumors.py news.parquet prices.parquet company_tickers.json js/rumor-replay.js` using the sources in that script.

### Quotes, charts and research

- **Settings → Up-to-date stock charts → Use backup stock quotes** requires both provider keys. It sends an affected symbol to Twelve Data at most once per minute if Finnhub fails or lags. It uses your chart quota. Turn it off to keep these requests manual.
- Stock charts offer 1, 2, 5, 10, 15 and 30 minute intervals. Crypto offers 5, 10, 15, 30 and 60 minutes. Some intervals combine finer bars. Extended prices depend on plan coverage. Times identify bar starts. Missing bars and delayed reports are possible.
- **Events** includes available recent rumors and reports by New York publication date. A marker can fall outside the visible window or on a nontrading day. It does not establish the cause of a price change.
- **Analysts, options & ownership** loads available Finnhub ratings, targets and reported insider purchases or sales on request. Check filings for amendments. Dated ownership, short interest and options histories use numbers you enter from comparable reports. No private broker data is fetched. The options flag compares volume with a historical average and gives no direction.
- **Dashboard** can move holdings above the chart or hide the portfolio index comparison. The chart’s SPY switch and wide-screen sidebar have separate controls.

### Portfolio checks

- **Fidelity CSV** supports a filtered USD stock history with the exact 13-column header shown in Settings. Keep only one account and supported transactions. Remove unrelated rows, footers and settlement fund entries. Check the import preview before accepting. Reinvestments require a matching cash dividend.
- **Account return including cash** starts with the first available closing balance. Automatic cash must be enabled. Recorded dividends count as cash. Estimated dividends do not. The dividend review shows possible matches without changing transactions.
- **Capital gains tax estimate** flags stock loss lots with nearby purchases in that portfolio. Review other accounts and substantially identical securities separately. Enter verified broker adjustments for the selected year. Those figures affect the planning estimate only and reset on close or year change. Check your broker's tax forms before filing.
- For mixed offers and spin-offs, use the broker's cash-in-lieu price and pooling method. The worksheet does not post an exchange or allocate taxable gains. Use **Buy only** in the allocation planner to preview purchases from available cash while retaining your reserve.

### Release validation

Run `node test/accessibility.mjs` with Playwright and axe-core 4.10.3 for the portfolio, research, trading and settings screens in both themes. Automated checks cannot replace screen-reader or physical device testing. Run `node test/visual.mjs` with Playwright 1.62.1 and Chromium 156.0.8078.79 on Linux for deterministic chart screenshots. Compare using the same fonts and browser build. Only use `--update` after inspecting intentional changes.

Run `python tools/rollback_plan.py <trusted-ancestor> --rehearse` to test a revert in an isolated worktree. It verifies the candidate tree and runs unit, mobile Chromium and offline tests. Use trusted revisions only because their scripts execute locally. It never changes the active branch or deploys a rollback.

### Physical iPhone release check

Use a test portfolio in Safari and in the installed Home Screen app. Use synthetic amounts and keep a separate backup.

1. On a chart, drag diagonally past the line and beyond the graph edge. The page should stay still until you lift your finger. Verify pinch zoom in portrait and landscape.
2. Draw on a price chart, close and reopen the app, and check that the drawing returns. Undo it and repeat. Turn the SPY comparison on, then open another symbol and check that the comparison is off.
3. Try all three privacy states. Switch apps while amounts are hidden. Check the app switcher, VoiceOver announcements, larger text and landscape safe areas.
4. Enable airplane mode after a successful load. Reopen the app, check saved prices and return online. Confirm a successful refresh before testing a password-protected restore into a disposable portfolio.
5. Record the iOS version, browser mode and any unexpected scrolling, clipping or lost changes. Safari does not provide periodic background checks.

### Troubleshooting

- **Empty 1D chart** — Check the Twelve Data key and plan. Turn off extended hours and retry. A single available bar cannot draw a line.
- **Incomplete returns** — Check the earliest purchase date, missing prices, manual split ratios and linked cash start date. A missing historical quote cannot safely be filled with a later price.
- **Unmatched import** — Compare the exact header in Settings, date format, trade direction and signed amount. Review duplicate warnings before trying again. Keep original files and restore from JSON when transferring the full portfolio.
- **Delayed news** — Check the latest publication time and unavailable publishers. A missing follow-up does not establish that a rumor remains open.

## Strategy ratings

Open **Screener → Strategy ratings** for the market, **Watchlist → Strategy ratings** for saved symbols, or **Strategy ratings** on a stock, ETF or coin. Select one of 15 patterns or the equal-weight average. Choose the next session or the next five. Search for a ticker and sort by historical rise rate, fall rate or name. Open a row for the exact rule, date, sample counts, unchanged closes and usual rise rate. Full privacy mode hides the ratings.

- The market publication evaluates up to 1,260 daily bars per eligible stock or ETF and the most recent Coinbase daily candle response per online USD pair. Crypto uses completed UTC days. Its snapshot refreshes with market publications, so weekends or provider delays can leave it behind. Newer saved device history can replace an older study. Check the date and sample size. The market file is downloaded on demand and can be cached offline.
- Each rule uses only the prices and volumes through each tested close. For the latest active direction, count earlier instances starting at the latest close with a complete outcome. Step back by the horizon after a match to avoid overlapping outcome windows within one rule. A bullish setup may historically have fallen more often than it rose. The baseline is the same symbol across non-overlapping windows regardless of pattern.
- The combined rise and fall percentages average the corresponding historical rates for active rules with at least 20 matches each. Flat closes make up the remainder. No rates are assigned to inactive or under-sampled rules. Signals overlap, and testing many rules across many symbols can produce extreme results by chance. These are descriptive frequencies, without fees or dividends. They do not establish future probabilities or trading profits.

### Strategy signals

Use **Explain this strategy** to review the selected setup and time horizon. The signal filter shows Buy, Sell, Hold or unrated assets. Green Buy requires a bullish setup, at least 55% historical rises and at least five percentage points above the asset’s usual rise rate. Red Sell uses the same thresholds for bearish setups and declines. The combined view uses a majority vote for direction and equal-weight historical rates. Yellow Hold covers ties and other qualified results that miss the thresholds. Stale data, inactive patterns and insufficient evidence remain unrated. These are screening defaults based on completed daily closes, without a live trading or account connection.

### Weighted strategies and leaderboard

Open **Screener → Strategy ratings** and choose **Relative strength momentum** or **Quality value**. The symbol view explains each factor, missing inputs and signal. These two models have separate horizons and use points out of 100. They stay outside the 15-pattern average of observed frequencies.

- **Momentum, 1–6 months.** Six-month peer rank 30, trend 20, volume 15, breakout 15, annual diluted EPS growth 10 and current news or rumor evidence 10. Rank stocks and funds together over 126 sessions and Coinbase USD pairs separately over 180 days. Buy requires 75 points, top-decile strength, price above the 50-session average above the 200 and the market benchmark above its 200-session average. The benchmarks are SPY and BTC. Missing earnings and news receive neutral scores. Fresh named deal coverage only reinforces direction with elevated volume.
- **Quality value, 3–10+ years.** Estimated capital returns 25, earnings yield 20, debt relative to equity 20, annual EPS growth 15, free cash flow 10 and revenue and margin consistency 10. Buy requires 75 points. Both models flag Sell at 35 or less and Hold otherwise. Quality needs two comparable US filings, USD statements and positive invested capital. Crypto is ineligible. A competitive advantage still requires qualitative review.
- **Leaderboard.** Compare the two screens with bullish setups for the 15 technical patterns over 48 consecutive 21-session periods. The technical rows measure raw bullish patterns, independently of the separate historical-rate signal threshold. The 12 most recent periods are a chronological holdout for fixed rules. Filter by SPY trend or rank by mean, median, advantage over gross SPY price returns, win rate, maximum drawdown or annualized Sharpe. Full-history rows also show overlapping 126- and 756-session basket returns. These do not establish ten-year performance.
- **Limits.** Historical membership uses surviving symbols in the current feed. Current-vintage accounts may include revisions. The replay waits until after the filing date and uses neutral news points because historical rumor coverage is incomplete. Entry is the close after selection. Charge 0.10% on each side with no taxes or dividends. A $5 million median daily turnover threshold and price continuity checks reduce artifacts. Missing entry or exit prices and fivefold daily discontinuities can bias results. Raw data, thresholds and trading costs can change the rankings.
