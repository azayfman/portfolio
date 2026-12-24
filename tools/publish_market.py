"""Writes closing prices and company facts for the most traded US stocks, one small file each, so the app works without a key.

    python3 tools/publish_market.py <folder with the dataset's files> <output folder> <dataset revision>

The data is defeatbeta/yahoo-finance-data on Hugging Face, published under ODC-By, which asks for the credit shown in the app.
Run by .github/workflows/market.yml, which downloads the files. Needs duckdb. Prices in it are already adjusted for splits.
"""
import datetime as dt
import json
import pathlib
import re
import sys

import duckdb

ENOUGH = 5e6  # dollars traded on an average day
ALWAYS = 'SPY IVV DIA IWM MDY IJR GLD IAU SLV TLT AAPL GOOGL NVDA MSFT AMZN SPCX AVGO META TSLA BRK-B LLY WMT XOM NEE WELL SCCO ANT'.split()
FUNDS = {'SPY': 'S&P 500 ETF', 'IVV': 'iShares S&P 500 ETF', 'DIA': 'Dow Jones ETF', 'IWM': 'US small companies ETF', 'MDY': 'S&P MidCap 400 ETF', 'IJR': 'S&P SmallCap 600 ETF',
         'GLD': 'Gold ETF', 'IAU': 'iShares Gold ETF', 'GLDM': 'Gold MiniShares ETF', 'SLV': 'Silver ETF', 'TLT': 'Long US Treasury bond ETF', 'JNK': 'High yield bond ETF', 'IBIT': 'iShares Bitcoin ETF',
         'FBTC': 'Fidelity Bitcoin ETF', 'ETHA': 'iShares Ethereum ETF', 'VTV': 'Vanguard Value ETF', 'QUAL': 'iShares Quality ETF', 'MTUM': 'iShares Momentum ETF', 'USMV': 'iShares Low Volatility ETF', 'USO': 'Oil ETF', 'UNG': 'Natural gas ETF'}
KEEP_UPPER = {'ETF', 'ETN', 'US', 'USA', 'UK', 'AI', 'II', 'III', 'IV', 'LP', 'LLC', 'PLC', 'NV', 'SA', 'AG', 'SE', 'ADR', 'REIT', 'S&P', 'SPDR', 'IBM', 'AMC', 'UPS', 'CVS', 'AT&T', 'KLA', 'NRG', 'MSCI', 'CME', 'DTE', 'PPG', 'PNC', 'HCA', 'CSX', 'EOG', 'EQT', 'WEC', 'NVR', 'TJX', 'CBRE', 'CDW', 'AES', 'RTX', 'GE', 'HP', 'BP', 'GSK', 'TD', 'UBS', 'ING', 'ASML', 'SAP'}
EPOCH = dt.date(1970, 1, 1)
number = lambda day: (dt.date.fromisoformat(day) - EPOCH).days


def tidy(name):
    """'APPLE INC /CA/' reads as 'Apple Inc'. Names that already mix cases are kept."""
    name = re.sub(r'\s*/([A-Z]{2,3}/?)?\s*$', '', name).strip()
    if name != name.upper():
        return name
    return ' '.join(w if w.strip('.,') in KEEP_UPPER else w.capitalize() for w in name.split())


def short(text, most=420):
    """The first sentences of a company description."""
    text, out = re.sub(r'\s+', ' ', text or '').strip(), ''
    for s in re.split(r'(?<=[a-z)][.])\s+(?=[A-Z])', text):
        if out and len(out) + len(s) > most:
            break
        out = f'{out} {s}'.strip()
    return out if len(out) <= most * 1.6 else out[:most].rsplit(' ', 1)[0] + '…'


def thin(days, closes):
    """Every day for the past 400 days, one close a week for six years, and one a month before that."""
    last, keep = days[-1], []
    for i, d in enumerate(days):
        age, following = last - d, days[i + 1] if i + 1 < len(days) else None
        week, month = lambda n: (n + 3) // 7, lambda n: (EPOCH + dt.timedelta(n)).month
        if age <= 400 or following is None or (week(d) != week(following) if age <= 2190 else month(d) != month(following)):
            keep.append(i)
    return [days[i] for i in keep], [closes[i] for i in keep]


def one_company(days, closes):
    """Where the current owner of a ticker begins. Tickers get reused: a break in trading with a leap in price gives it away."""
    start = 0
    for i in range(1, len(days)):
        gap, leap = days[i] - days[i - 1], max(closes[i] / closes[i - 1], closes[i - 1] / closes[i])
        if gap >= 7 and leap > 2 or gap > 20 and leap > 1.6:
            start = i
    return start


def main(source, output, revision):
    source, output = pathlib.Path(source), pathlib.Path(output)
    q = lambda sql: duckdb.sql(sql).fetchall()
    prices = f"'{source}/stock_prices.parquet'"
    newest = q(f'select max(report_date) from {prices}')[0][0]
    recent = (dt.date.fromisoformat(newest) - dt.timedelta(30)).isoformat()
    fresh = (dt.date.fromisoformat(newest) - dt.timedelta(10)).isoformat()
    symbols = {s for s, in q(f"""select symbol from {prices} where report_date > '{recent}' and close > 0 group by 1
        having max(report_date) > '{fresh}' and (sum(close * volume) / 21 >= {ENOUGH} or symbol in {tuple(ALWAYS)})""")}
    symbols = {s for s in symbols if re.fullmatch(r'[A-Z]{1,5}(-[A-Z])?', s)}  # leaves out preferred shares and warrants
    duckdb.sql('create table want(symbol varchar)')
    duckdb.executemany('insert into want values (?)', [[s] for s in sorted(symbols)])

    tickers = {t['ticker']: t for t in json.loads((source / 'company_tickers.json').read_text()).values()}
    profile = {r[0]: r[1:] for r in q(f"select symbol, sector, industry, country, long_business_summary from '{source}/stock_profile.parquet' semi join want using (symbol)")}
    group = lambda sql: {r[0]: r[1] for r in q(sql)}
    splits = group(f"select symbol, list([report_date, split_factor] order by report_date) from '{source}/stock_split_events.parquet' semi join want using (symbol) group by 1")
    dividends = group(f"select symbol, list([report_date, amount::varchar] order by report_date) from '{source}/stock_dividend_events.parquet' semi join want using (symbol) where report_date > '{int(newest[:4]) - 6}' and amount > 0 group by 1")
    reports = group(f"select symbol, list(report_date order by report_date desc)[:6] from '{source}/stock_earning_calendar.parquet' semi join want using (symbol) group by 1")
    earned = {r[0]: r[1:] for r in q(f"select symbol, arg_max(tailing_eps, report_date)::double, max(report_date), arg_max(update_time, report_date) from '{source}/stock_tailing_eps.parquet' semi join want using (symbol) group by 1")}
    issued = {r[0]: r[1:] for r in q(f"select symbol, arg_max(shares_outstanding, report_date), max(report_date) from '{source}/stock_shares_outstanding.parquet' semi join want using (symbol) group by 1")}

    (output / 's').mkdir(parents=True, exist_ok=True)
    index = []
    rows = duckdb.sql(f"""select symbol, list(report_date order by report_date), list(close::double order by report_date), arg_max([open, high, low]::double[], report_date)
        from {prices} semi join want using (symbol) where close > 0 group by 1 order by 1""").fetchall()
    for symbol, days, closes, day_range in rows:
        name = FUNDS.get(symbol) or tidy(tickers.get(symbol, {}).get('title', '')) or symbol
        sector, industry, country, about = profile.get(symbol, (None,) * 4)
        days = [number(x) for x in days]
        start = one_company(days, closes)
        since = days[start] if start else 0
        d, p = thin(days[start:], closes[start:])
        file = {'n': name, 'd': [d[0], *(b - a for a, b in zip(d, d[1:]))], 'p': [float(f'{x:.6g}') for x in p], 'q': day_range}
        for key, value in {'s': sector, 'i': industry, 'c': country, 'a': short(about)}.items():
            if value:
                file[key] = value
        ratios = []
        for day, factor in splits.get(symbol, []):
            a, b = factor.split(':')
            if float(b) > 0 and float(a) > 0 and a != b and number(day) >= since:
                ratios.append([number(day), round(float(a) / float(b), 6)])
        if ratios:
            file['x'] = ratios[-12:]
        paid = [[number(day), float(amount)] for day, amount in dividends.get(symbol, []) if number(day) >= since]
        if paid:
            file['v'] = paid
        if symbol in reports:
            file['e'] = [number(x) for x in reports[symbol]]
        # A split after the last report would leave these two on the old footing, so they wait for the next report.
        # Foreign companies report in other currencies and trade here as receipts for several shares.
        split = max((day for day, _ in ratios), default=0)
        home = country == 'United States' and tickers.get(symbol, {}).get('financial_currency', 'USD') == 'USD'
        old = number(newest) - 220
        if home and symbol in issued and issued[symbol][0] and number(issued[symbol][1]) > max(split, old):
            file['m'] = issued[symbol][0]
        if home and symbol in earned and earned[symbol][0] and number(earned[symbol][1]) > max(split, old):
            file['r'] = round(earned[symbol][0], 4)
        shown = symbol.replace('-', '.')
        (output / 's' / f'{shown}.json').write_text(json.dumps(file, separators=(',', ':'), ensure_ascii=False))
        index.append([shown, name])
    for symbol in ('SPY', 'AAPL', 'MSFT', 'BRK.B'):
        assert (output / 's' / f'{symbol}.json').exists(), f'{symbol} is missing'
    assert len(index) > 1500, f'only {len(index)} symbols'
    (output / 'index.json').write_text(json.dumps({'day': number(newest), 'symbols': index}, separators=(',', ':'), ensure_ascii=False))
    (output / 'latest.json').write_text(json.dumps({'revision': revision}))
    print(len(index), 'symbols up to', newest)


if __name__ == '__main__':
    main(*sys.argv[1:])
