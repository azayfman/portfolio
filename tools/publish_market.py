"""Writes closing prices and company facts for the most traded US stocks, one small file each, so the app works without a key.

    python3 tools/publish_market.py <folder with the dataset's files> <output folder> <dataset revision>

The data is defeatbeta/yahoo-finance-data on Hugging Face, published under ODC-By, which asks for the credit shown in the app.
Run by .github/workflows/market.yml, which downloads the files. Needs duckdb. Prices in it are already adjusted for splits.
"""
import datetime as dt
from functools import lru_cache
import json
import pathlib
import re
import sys
import statistics

import duckdb

ENOUGH = 5e6  # dollars traded on an average day
ALWAYS = 'SPY IVV DIA IWM MDY IJR GLD IAU SLV TLT AAPL GOOGL NVDA MSFT AMZN SPCX AVGO META TSLA BRK-B LLY WMT XOM NEE WELL SCCO ANT'.split()
FUNDS = {'SPY': 'S&P 500 ETF', 'IVV': 'iShares S&P 500 ETF', 'DIA': 'Dow Jones ETF', 'IWM': 'US small companies ETF', 'MDY': 'S&P MidCap 400 ETF', 'IJR': 'S&P SmallCap 600 ETF',
         'GLD': 'Gold ETF', 'IAU': 'iShares Gold ETF', 'GLDM': 'Gold MiniShares ETF', 'SLV': 'Silver ETF', 'TLT': 'Long US Treasury bond ETF', 'JNK': 'High yield bond ETF', 'IBIT': 'iShares Bitcoin ETF',
         'FBTC': 'Fidelity Bitcoin ETF', 'ETHA': 'iShares Ethereum ETF', 'VTV': 'Vanguard Value ETF', 'QUAL': 'iShares Quality ETF', 'MTUM': 'iShares Momentum ETF', 'USMV': 'iShares Low Volatility ETF', 'USO': 'Oil ETF', 'UNG': 'Natural gas ETF'}
KEEP_UPPER = {'ETF', 'ETN', 'US', 'USA', 'UK', 'AI', 'II', 'III', 'IV', 'LP', 'LLC', 'PLC', 'NV', 'SA', 'AG', 'SE', 'ADR', 'REIT', 'S&P', 'SPDR', 'IBM', 'AMC', 'UPS', 'CVS', 'AT&T', 'KLA', 'NRG', 'MSCI', 'CME', 'DTE', 'PPG', 'PNC', 'HCA', 'CSX', 'EOG', 'EQT', 'WEC', 'NVR', 'TJX', 'CBRE', 'CDW', 'AES', 'RTX', 'GE', 'HP', 'BP', 'GSK', 'TD', 'UBS', 'ING', 'ASML', 'SAP'}
EPOCH = dt.date(1970, 1, 1)


# Symbols share the same trading calendar. Bound both caches even when
# the input also contains filing and earnings dates outside that calendar.
@lru_cache(maxsize=32768)
def number(day):
    return (dt.date.fromisoformat(day) - EPOCH).days


@lru_cache(maxsize=32768)
def month(day):
    return (EPOCH + dt.timedelta(day)).month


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
    for i in range(len(days) - 1):
        d, following = days[i], days[i + 1]
        age = last - d
        if age > 2190:
            if month(d) == month(following):
                continue
        elif age > 400 and (d + 3) // 7 == (following + 3) // 7:
            continue
        keep.append(i)
    keep.append(len(days) - 1)
    return [days[i] for i in keep], [closes[i] for i in keep]


def one_company(days, closes):
    """Where the current owner of a ticker begins. Tickers get reused: a break in trading with a leap in price gives it away."""
    start = 0
    for i in range(1, len(days)):
        gap = days[i] - days[i - 1]
        if gap < 7:
            continue
        leap = max(closes[i] / closes[i - 1], closes[i - 1] / closes[i])
        if leap > 2 or gap > 20 and leap > 1.6:
            start = i
    return start


def relative_strength(closes):
    """Wilder RSI(14), seeded from the first 14 changes. Keep six readings for rebounds."""
    changes = [b - a for a, b in zip(closes, closes[1:])]
    up = sum(max(x, 0) for x in changes[:14]) / 14
    down = sum(max(-x, 0) for x in changes[:14]) / 14
    values = []
    for x in changes[14:]:
        up = (13 * up + max(x, 0)) / 14
        down = (13 * down + max(-x, 0)) / 14
        values.append(100 * up / (up + down) if up + down else 50)
    return values[-6:]


def eps_growth(reports, day, split):
    """Compare trailing earnings per share for fiscal periods about a year apart."""
    if not reports:
        return None
    last, current = reports[-1]
    candidates = [(d, n) for d, n in reports[:-1] if 350 <= last - d <= 380]
    if not candidates or not 0 <= day - last <= 220:
        return None
    before, prior = min(candidates, key=lambda r: abs(last - r[0] - 365))
    if prior <= 0 or split >= before:
        return None
    return [last, round((current / prior - 1) * 100, 2)]


def indicators(prices, highs, volumes):
    """The last close is excluded from both the breakout and volume reference windows."""
    if len(prices) != 200 or len(highs) != 21 or len(volumes) != 21:
        return None
    if not all(x and x > 0 for x in prices + highs + volumes):
        return None
    rsi = relative_strength(prices)
    returns = [100 * (b / a - 1) for a, b in zip(prices[-22:-1], prices[-21:])]
    mean = sum(returns) / len(returns)
    swing = (sum((r - mean) ** 2 for r in returns) / len(returns)) ** .5
    return {
        'closes': prices[-22:],
        'averages': [round(sum(prices[-n:]) / n, 4) for n in (20, 50, 200)],
        'high': max(highs[:-1]), 'level': max(highs[1:]),
        'medianVolumeRatio': round(volumes[-1] / statistics.median(volumes[:-1]), 4),
        'volume': round(volumes[-1] * 20 / sum(volumes[:-1]), 4),
        'rsi': round(rsi[-1], 2), 'lowRsi': round(min(rsi[:-1]), 2),
        'swing': round(swing, 2),
        'turnover': round(sum(p * v for p, v in zip(prices[-20:], volumes[-20:])) / 20),
    }


def publish_scan(source, output, prices, companies):
    """One download for the whole scan. Align sessions to SPY, including around holidays."""
    sessions = duckdb.sql(f"""select report_date, close::double from {prices}
        where symbol='SPY' and close>0 and volume>0 order by report_date desc limit 200""").fetchall()[::-1]
    assert len(sessions) == 200 and len(set(d for d, _ in sessions)) == 200
    days = [number(d) for d, _ in sessions]
    last = sessions[-1][0]
    financials = {}
    for symbol, period, eps in duckdb.sql(f"""select symbol, report_date, tailing_eps::double
        from '{source}/stock_tailing_eps.parquet' semi join want using (symbol)
        where report_date between '{int(last[:4]) - 2}' and '{last}' and tailing_eps is not null
        order by report_date""").fetchall():
        financials.setdefault(symbol, []).append((number(period), eps))
    rows = duckdb.sql(f"""with trading_days as (
        select report_date from {prices} where symbol='SPY' and volume>0 and close>0 and report_date >= '{sessions[0][0]}'
    ) select symbol, list(close::double order by report_date),
        list(high::double order by report_date) filter (report_date >= '{sessions[-21][0]}'),
        list(volume order by report_date) filter (report_date >= '{sessions[-21][0]}')
        from {prices} semi join want using (symbol) semi join trading_days using (report_date)
        where report_date >= '{sessions[0][0]}' group by symbol having count(distinct report_date)=200
        order by symbol""").fetchall()
    results = []
    for symbol, closes, highs, volumes in rows:
        if symbol not in companies:
            continue
        name, sector, home, split, since, annual = companies[symbol]
        if since > days[0]:
            continue
        metrics = indicators(closes, highs, volumes)
        if metrics:
            growth = eps_growth(financials.get(symbol), days[-1], split) if home else None
            if annual and days[-1]-550 <= annual['end'] <= annual['filed'] <= days[-1]:
                revenue = annual['total_revenue']
                margin = lambda key: round(annual[key] / revenue, 6) if key in annual else None
                metrics['annual'] = [annual['end'], annual['filed'],
                    round(revenue / annual['prior'] - 1, 6) if annual.get('prior') else None,
                    margin('net_income'), margin('free_cash_flow')]
            results.append(dict(symbol=symbol.replace('-', '.'), name=name, sector=sector, eps=growth, **metrics))
    assert len(results) > 1000, f'only {len(results)} stocks with complete data'
    feed = {'version': 1, 'days': days[-22:], 'spy': [c for _, c in sessions[-22:]], 'stocks': results}
    (output / 's' / '_screen.json').write_text(json.dumps(feed, separators=(',', ':'), ensure_ascii=False, allow_nan=False))
    print(len(results), 'stocks screened through', last)


def publish_bars(output, prices, starts, newest):
    """Detailed history loads only for opened charts. Keep at least five
    years of trading sessions, then calendar months with their true extremes.
    A ticker's previous owner and invalid quotes must never enter a bar.
    """
    duckdb.sql('create table since(symbol varchar, first_day varchar)')
    duckdb.executemany('insert into since values (?, ?)', list(starts.items()))
    cutoff = f'{int(newest[:4]) - 5}-01-01'
    result = duckdb.execute(f"""
        with periods as (
          select symbol, report_date,
              if(report_date < '{cutoff}', left(report_date, 7), report_date) as period,
              open, high, low, close, volume
          from {prices} join since using(symbol)
          where report_date >= first_day and close > 0
        )
        select symbol,
          date_diff('day', date '1970-01-01', min(report_date)::date) as starts,
          date_diff('day', date '1970-01-01', max(report_date)::date) as ends,
          arg_min(open, report_date)::double, max(high)::double, min(low)::double,
          arg_max(close, report_date)::double,
          if(bool_and(coalesce(volume > 0, false)), sum(volume)::bigint, null)
        from periods group by symbol, period
        having bool_and(coalesce(low > 0 and low <= least(open, close)
          and high >= greatest(open, close) and open is not null, false))
        order by symbol, ends
    """)
    current, bars = None, []
    def write():
        path = output / 's' / (current.replace('-', '.') + '.bars.json')
        path.write_text(json.dumps(bars, separators=(',', ':'), allow_nan=False))
    while rows := result.fetchmany(40000):
        for symbol, start, end, opening, high, low, close, volume in rows:
            if current != symbol:
                if current:
                    write()
                current, bars = symbol, []
            bars.append([end, close, opening, high, low] + ([start, volume] if volume else [start] if start != end else []))
    if current:
        write()
    assert (output / 's' / 'SPY.bars.json').stat().st_size > 1000


def company_reports(source, tickers, newest):
    """Only link filings matching the company's current SEC identifier."""
    filings, statements = {}, {}
    first = (dt.date.fromisoformat(newest) - dt.timedelta(days=3000)).isoformat()
    for symbol, cik, form, filed, period, accession in duckdb.sql(f"""
        select symbol,try_cast(cik as bigint),form_type,filing_date,report_date,accession_number
        from '{source}/stock_sec_filing.parquet' semi join want using(symbol)
        where filing_date between '{first}' and '{newest}' and (form_type='10-K' or filing_date >= '{int(newest[:4])-3}') and form_type in (
          '10-K','10-Q','8-K','4','4/A','SC 13G','SC 13G/A','SC 13D','SC 13D/A',
          'SCHEDULE 13G','SCHEDULE 13G/A','SCHEDULE 13D','SCHEDULE 13D/A')
        order by symbol,filing_date desc,accession_number desc""").fetchall():
        if not cik or cik != tickers.get(symbol, {}).get('cik_str') or not re.fullmatch(r'\d{10}-\d{2}-\d{6}', accession or ''):
            continue
        filings.setdefault(symbol, []).append([form, number(filed), cik, accession, number(period) if period else None])
    for symbol, period, name, value in duckdb.sql(f"""
        select symbol,report_date,item_name,max(item_value)::double
        from '{source}/stock_statement.parquet' semi join want using(symbol)
        where report_date between '{first}' and '{newest}' and period_type='annual'
          and item_name in ('total_revenue','net_income','free_cash_flow','total_debt','cash_and_cash_equivalents','operating_income',
            'gross_profit','operating_cash_flow','capital_expenditure','current_assets','current_liabilities',
            'diluted_eps','stockholders_equity','total_assets')
          and item_value is not null group by symbol,report_date,item_name
        having count(distinct item_value)=1 order by report_date desc""").fetchall():
        statements.setdefault(symbol, {}).setdefault(number(period), {})[name] = value
    return filings, statements


def factor_history(forms, statements, since):
    """Pair consecutive annual accounts only when both filings can be dated."""
    reports = {}
    for kind, filed, _, _, end in forms:
        if kind != '10-K' or not end or not since <= end <= filed <= end + 190:
            continue
        matches = [d for d in statements if d >= since and abs(d-end) <= 10]
        if len(matches) == 1:
            d = matches[0]
            reports[d] = min(filed, reports.get(d, filed))
    result = []
    for d in sorted(reports, reverse=True):
        prior = [p for p in reports if 345 <= d-p <= 385 and reports[p] < reports[d]]
        current = statements[d]
        before = statements[prior[0]] if len(prior) == 1 else {}
        result.append(dict(end=d, filed=reports[d], sales=current.get('total_revenue'),
            prevSales=before.get('total_revenue'), net=current.get('net_income'),
            prevNet=before.get('net_income'), op=current.get('operating_income'),
            eps=current.get('diluted_eps'), prevEPS=before.get('diluted_eps'),
            fcf=current.get('free_cash_flow'), prevFCF=before.get('free_cash_flow'),
            equity=current.get('stockholders_equity'), debt=current.get('total_debt'),
            cash=current.get('cash_and_cash_equivalents')))
    return result


def report_details(forms, statements, since, home):
    valid = [r for r in forms if r[1] >= since and (not r[4] or r[4] >= since)]
    latest = {}
    insider, large = [], []
    for form in valid:
        if form[0] in ('10-K','10-Q','8-K'):
            latest.setdefault(form[0], form[:4])
        elif form[0] in ('4','4/A'):
            insider.append(form[:4])
        elif form[0].startswith(('SC 13','SCHEDULE 13')):
            large.append(form[:4])
    result = {'forms': list(latest.values())} if latest else {}
    if insider or large:
        result['ownership'] = insider[:5] + large[:5]
    if home:
        # Vendor periods can use month-end instead of the issuer's exact fiscal end.
        for form, filed, cik, accession, end in valid:
            if form != '10-K' or not end:
                continue
            matches = [d for d in statements if d >= since and abs(d-end) <= 10]
            if len(matches) != 1:
                break
            day = matches[0]
            values = statements[day]
            if values.get('total_revenue', 0) <= 0:
                break
            result['annual'] = dict(values, end=end, filed=filed)
            prior = [v['total_revenue'] for d,v in statements.items() if d >= since and
                     345 <= day-d <= 385 and v.get('total_revenue',0) > 0]
            if len(prior) == 1:
                result['annual']['prior'] = prior[0]
            break
    return result


def histories(prices):
    """Read a bounded batch of symbols instead of materializing every price in Python."""
    result = duckdb.execute(f"""select symbol, list(report_date order by report_date), list(close::double order by report_date), arg_max([open, high, low]::double[], report_date)
        from {prices} semi join want using (symbol) where close > 0 group by 1 order by 1""")
    while batch := result.fetchmany(32):
        yield from batch
        del batch  # release this batch before fetching the next one


def main(source, output, revision):
    source, output = pathlib.Path(source), pathlib.Path(output)
    # A format change must also invalidate daily facts on existing devices.
    revision = f'{revision}.4'
    q = lambda sql: duckdb.sql(sql).fetchall()
    prices = f"'{source}/stock_prices.parquet'"
    newest = q(f'select max(report_date) from {prices}')[0][0]
    if newest > dt.datetime.now(dt.timezone.utc).date().isoformat():
        raise ValueError('Closing prices are future dated')
    if q(f"select count(distinct symbol) from {prices} where report_date='{newest}' and close>0 and volume>0")[0][0] < 1500:
        raise ValueError('Latest market session is incomplete')
    if not q(f"select 1 from {prices} where report_date='{newest}' and close>0 and volume>0 and symbol='SPY'"):
        raise ValueError('Missing SPY for latest session')
    recent = (dt.date.fromisoformat(newest) - dt.timedelta(30)).isoformat()
    fresh = (dt.date.fromisoformat(newest) - dt.timedelta(10)).isoformat()
    symbols = {s for s, in q(f"""select symbol from {prices} where report_date > '{recent}' and close > 0 group by 1
        having max(report_date) > '{fresh}' and (sum(close * volume) / 21 >= {ENOUGH} or symbol in {tuple(ALWAYS)})""")}
    symbols = {s for s in symbols if re.fullmatch(r'[A-Z]{1,5}(-[A-Z])?', s)}  # leaves out preferred shares and warrants
    duckdb.sql('create table want(symbol varchar)')
    duckdb.executemany('insert into want values (?)', [[s] for s in sorted(symbols)])

    tickers = {t['ticker']: t for t in json.loads((source / 'company_tickers.json').read_text()).values()}
    forms, statements = company_reports(source, tickers, newest)
    profile = {r[0]: r[1:] for r in q(f"select symbol, sector, industry, country, long_business_summary from '{source}/stock_profile.parquet' semi join want using (symbol)")}
    group = lambda sql: {r[0]: r[1] for r in q(sql)}
    splits = group(f"select symbol, list([report_date, split_factor] order by report_date) from '{source}/stock_split_events.parquet' semi join want using (symbol) group by 1")
    dividends = group(f"select symbol, list([report_date, amount::varchar] order by report_date) from '{source}/stock_dividend_events.parquet' semi join want using (symbol) where amount > 0 group by 1")
    reports = group(f"select symbol, list(report_date order by report_date desc)[:6] from '{source}/stock_earning_calendar.parquet' semi join want using (symbol) group by 1")
    earned = {r[0]: r[1:] for r in q(f"select symbol, arg_max(tailing_eps, report_date)::double, max(report_date), arg_max(update_time, report_date) from '{source}/stock_tailing_eps.parquet' semi join want using (symbol) group by 1")}
    issued = {r[0]: r[1:] for r in q(f"select symbol, arg_max(shares_outstanding, report_date), max(report_date) from '{source}/stock_shares_outstanding.parquet' semi join want using (symbol) group by 1")}

    (output / 's').mkdir(parents=True, exist_ok=True)
    index, companies, starts, accounts = [], {}, {}, {}
    for symbol, days, closes, day_range in histories(prices):
        name = FUNDS.get(symbol) or tidy(tickers.get(symbol, {}).get('title', '')) or symbol
        sector, industry, country, about = profile.get(symbol, (None,) * 4)
        dates = days
        days = [number(x) for x in days]
        start = one_company(days, closes)
        starts[symbol] = dates[start]
        since = days[start] if start else 0
        d, p = thin(days[start:], closes[start:])
        if not all(b > a for a, b in zip(d, d[1:])):
            raise ValueError(f'Duplicate or out-of-order quotes for {symbol}')
        file = {'revision': revision, 'n': name, 'd': [d[0], *(b - a for a, b in zip(d, d[1:]))], 'p': p}
        opening, high, low = day_range
        if None not in day_range and 0 < low <= min(opening, p[-1]) <= max(opening, p[-1]) <= high:
            file['q'] = day_range
        for key, value in {'s': sector, 'i': industry, 'c': country, 'a': short(about)}.items():
            if value:
                file[key] = value
        ratios = []
        for day, factor in splits.get(symbol, []):
            a, b = factor.split(':')
            if float(b) > 0 and float(a) > 0 and float(a) != float(b) and since <= number(day) <= days[-1]:
                ratios.append([number(day), float(a) / float(b)])
        if ratios:
            file['x'] = ratios
        paid = [[number(day), float(amount)] for day, amount in dividends.get(symbol, []) if since <= number(day) <= days[-1]]
        if paid:
            file['v'] = paid
        if symbol in reports:
            file['e'] = [number(x) for x in reports[symbol]]
        # A split after the last report would leave these two on the old footing, so they wait for the next report.
        # Foreign companies report in other currencies and trade here as receipts for several shares.
        split = max((day for day, _ in ratios), default=0)
        home = country == 'United States' and tickers.get(symbol, {}).get('financial_currency') == 'USD'
        if symbol not in FUNDS:
            filings = forms.get(symbol, [])
            if home:
                accounts[symbol.replace('-', '.')] = factor_history(filings, statements.get(symbol, {}), since)
            file.update(report_details([f for f in filings if f[1] >= number(newest)-1100], statements.get(symbol, {}), since, home))
            if 'annual' in file:
                file['annual'].pop('diluted_eps', None)
        if sector and symbol not in FUNDS:
            companies[symbol] = (name, sector, home, split, since, file.get('annual'))
        old = number(newest) - 220
        if home and symbol in issued and issued[symbol][0] and number(issued[symbol][1]) > max(split, old):
            file['m'] = issued[symbol][0]
        if home and symbol in earned and earned[symbol][0] and number(earned[symbol][1]) > max(split, old):
            file['r'] = round(earned[symbol][0], 4)
        shown = symbol.replace('-', '.')
        (output / 's' / f'{shown}.json').write_text(json.dumps(file, separators=(',', ':'), ensure_ascii=False, allow_nan=False))
        index.append([shown, name])
    for symbol in ('SPY', 'AAPL', 'MSFT', 'BRK.B'):
        assert (output / 's' / f'{symbol}.json').exists(), f'{symbol} is missing'
    assert len(index) > 1500, f'only {len(index)} symbols'
    (output / 'accounts-input.json').write_text(json.dumps(accounts, allow_nan=False))
    publish_scan(source, output, prices, companies)
    publish_bars(output, prices, starts, newest)
    (output / 'index.json').write_text(json.dumps({'revision': revision, 'day': number(newest), 'symbols': index}, separators=(',', ':'), ensure_ascii=False))
    (output / 'latest.json').write_text(json.dumps({'revision': revision, 'day': number(newest)}))
    print(len(index), 'symbols up to', newest)


if __name__ == '__main__':
    main(*sys.argv[1:])
