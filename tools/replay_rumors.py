"""Rebuild the historical headline replay. Requires DuckDB and Node.js.

Use data/US/{stock_news,stock_prices}.parquet and company_tickers.json from
defeatbeta/yahoo-finance-data (ODC-By). Only date, title and issuer metadata
are read for news. Nothing identifying a specific article is published.
"""
import argparse
import bisect
import collections
import datetime
import hashlib
import json
from pathlib import Path
import statistics
import subprocess
import tempfile

import duckdb

ROOT = Path(__file__).resolve().parent.parent
SPLIT = '2026-07-01'


def classify(con, news, names):
    # Deterministic grouping and hash, independent of the parquet ordering.
    con.read_parquet(str(news)).create_view('news')
    with tempfile.TemporaryDirectory() as tmp:
        metadata = Path(tmp) / 'reports.jsonl'
        con.execute("""copy (select report_date, replace(replace(title, chr(8232), ' '), chr(8233), ' ') as title, list(distinct symbol order by symbol) symbols
            from news where title is not null and symbol is not null and report_date >= '2025-01-01'
            group by 1,2 order by 1,2) to ? (format json, array false)""", [str(metadata)])
        with metadata.open('rb') as f:
            result = subprocess.run(['node', str(ROOT / 'tools/replay_headlines.mjs'), str(names)],
                                    stdin=f, stdout=subprocess.PIPE, check=True)
    return json.loads(result.stdout)


def paper_trades(records, days, prices):
    """Hold from the first later close to the first close after a response or five sessions.

    When the feed only has dates, two headlines on one day cannot be ordered.
    Allow a full five-session observation window even for early exits.
    """
    responses = collections.defaultdict(dict)
    leads = set()
    for d, symbol, topic, kind in sorted(records):
        if kind == 'rumor':
            leads.add((d, symbol, topic))
        else:
            responses[symbol, topic].setdefault(d, kind)
    last = {}
    used = set()
    results = []
    for date, symbol, topic in sorted(leads):
        row = {'date': date, 'symbol': symbol, 'topic': topic.split(' · ')[0]}
        results.append(row)
        start = bisect.bisect_right(days, date)
        prior = bisect.bisect_left(days, date)
        stop = start + 5
        if stop >= len(days):
            row['skip'] = 'pending'
            continue
        if prior < 20:
            row['skip'] = 'noHistory'
            continue
        stock = prices.get(symbol, {})
        history = [stock.get(d) for d in days[prior-20:prior]]
        if not all(history):
            row['skip'] = 'noHistory'
            continue
        if history[-1][0] < 5 or statistics.median(p*v for p,v in history) < 1_000_000:
            row['skip'] = 'thin'
            continue
        key = symbol, topic
        day = datetime.date.fromisoformat(date)
        if (symbol, start) in used or (key in last and day <= last[key]):
            row['skip'] = 'repeat'
            continue
        response = next((d for d in responses[key] if date <= d <= (day+datetime.timedelta(days=7)).isoformat()), None)
        if response == date:
            row['skip'] = 'sameDay'
            continue
        # A Friday lead can be answered over the weekend. For a response
        # dated on entry day, we cannot know whether it preceded the close.
        if response and response <= days[start]:
            row['skip'] = 'beforeEntry'
            continue
        used.add((symbol,start))
        # A time-based cooldown never depends on a later price being available.
        last[key] = day + datetime.timedelta(days=7)
        exit_index = bisect.bisect_right(days, response) if response else stop+1
        reason = responses[key][response] if exit_index <= stop else 'timeout'
        exit_index = min(exit_index, stop)
        row.update(entry=days[start], exit=days[exit_index], reason=reason)
        if not stock.get(days[start]) or not stock.get(days[exit_index]):
            row['skip'] = 'missing'
            continue
        spy = prices['SPY']
        row['spy'] = spy[days[exit_index]][0] / spy[days[start]][0] - 1
        row['move'] = stock[days[exit_index]][0] / stock[days[start]][0] - 1
        if stock.get(days[stop]):
            row['fixed'] = stock[days[stop]][0] / stock[days[start]][0] - 1
    return results


def summary(rows):
    skipped = collections.Counter(r['skip'] for r in rows if 'skip' in r)
    done = [r for r in rows if 'move' in r]
    paired = [r for r in done if r['reason'] != 'timeout' and 'fixed' in r]
    result = {'candidates': len(rows), 'skips': dict(sorted(skipped.items())), 'n':len(done),
              'matched':len(paired), 'dates':len({r['entry'] for r in done}),
              'issuers':len({r['symbol'] for r in done})}
    if not done:
        return result
    def mean(values):
        return round(statistics.mean(values), 7)
    result.update(mean=mean(r['move'] for r in done), spy=mean(r['spy'] for r in done),
                  worst=round(min(r['move'] for r in done),7), best=round(max(r['move'] for r in done),7),
                  hits=sum(r['move']>r['spy'] for r in done),
                  positive=sum(r['move']>0 for r in done), median=round(statistics.median(r['move'] for r in done),7),
                  reasons=dict(sorted(collections.Counter(r['reason'] for r in done).items())))
    # Stress missing entry/exit data as a complete loss, never a flat return.
    result['stress'] = mean([r['move'] for r in done]+[-1]*skipped['missing'])
    dates = collections.defaultdict(list)
    for r in done:
        dates[r['entry']].append(r['move']-r['spy'])
    result['dayExcess'] = mean(statistics.mean(v) for v in dates.values())
    # Compare both rules on exactly the same entries. No-response trades
    # belong in both legs, even when the resulting difference is zero.
    comparable = [r for r in done if 'fixed' in r]
    result['comparable'] = len(comparable)
    if comparable:
        result['strategy'] = mean(r['move'] for r in comparable)
        result['hold'] = mean(r['fixed'] for r in comparable)
    result['netHits'] = {}
    for bps in [0,5,10,25,50,100]:
        factor = (10000-bps)/(10000+bps)
        result['netHits'][str(bps)] = sum((1+r['move'])*factor > 1+r['spy'] for r in done)
    if paired:
        result['response'] = mean(r['move'] for r in paired)
        result['fixed'] = mean(r['fixed'] for r in paired)
        result['better'] = sum(r['move']>r['fixed'] for r in paired)
    return result


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    for key in ['news','prices','names','output']:
        parser.add_argument(key,type=Path)
    args=parser.parse_args()
    con=duckdb.connect()
    con.execute("set threads=2; set memory_limit='1500MB'")
    report=classify(con,args.news,args.names)
    records=report.pop('events')
    con.read_parquet(str(args.prices)).create_view('prices')
    prices=collections.defaultdict(dict)
    symbols=sorted({r[1] for r in records if r[3]=='rumor'} | {'SPY'})
    for s,d,p,v in con.execute("""select symbol,report_date,close::double,volume from prices
            where symbol in (select unnest(?)) and report_date>='2024-10-01' and close>0 and volume>0""",[symbols]).fetchall():
        prices[s][d]=(p,v)
    days=sorted(prices['SPY'])
    trades=paper_trades(records,days,prices)
    def sha(file):
        with file.open('rb') as f:
            return hashlib.file_digest(f,'sha256').hexdigest()
    report.update(pricesHash=sha(args.prices),namesHash=sha(args.names),classifierHash=sha(ROOT/'js/events.js'),
                  start=min(r[0] for r in records),through=days[-1],split=SPLIT,
                  early=summary([r for r in trades if r['date']<SPLIT]),
                  late=summary([r for r in trades if r['date']>=SPLIT]),all=summary(trades))
    payload=json.dumps(report,indent=2,sort_keys=True)
    if args.output.suffix == '.js':
        payload='// Generated by tools/replay_rumors.py. Daily headline metadata and prices from defeatbeta/yahoo-finance-data.\nexport default '+payload+';'
    args.output.write_text(payload+'\n')


if __name__=='__main__':
    main()
