"""Create a small offline educational replay pack from Marilux sample bars.

Usage: python tools/practice_samples.py /path/to/minute-files
Source and terms: https://huggingface.co/datasets/marilux-data/us-stocks-1min-daily-bars-sample
Revision 50e8505e4189485211db93533fe9049ac50a7da2. Credit Marilux, marilux.dev.
Only four selected regular sessions, rounded to cents. Do not ship source CSVs.
"""
import csv
import datetime as dt
import json
import pathlib
import sys
from decimal import Decimal

symbols = 'SPY QQQ IWM DIA AAPL AMD AMZN GOOGL META MSFT NVDA TSLA'.split()
dates = ['2026-11-' + n for n in ('03','09','18','25')]
def prepare(folder):
    result = {}
    for symbol in symbols:
        path = next(folder.glob(symbol+'_1min_adj_*.csv'), folder/(symbol+'.csv'))
        with path.open() as f:
            records = {row['datetime_et']: row for row in csv.DictReader(f)}
        for date in dates:
            start = dt.datetime.fromisoformat(date+'T09:30')
            bars = []
            for i in range(390):
                row = records[str(start+dt.timedelta(minutes=i))]
                o,h,l,c = [round(100*Decimal(row[k])) for k in ('open','high','low','close')]
                v = int(row['volume'])
                if not (0 < l <= min(o,c) <= max(o,c) <= h and v > 0):
                    raise ValueError((symbol,date,i))
                bars.append([c,o-c,h-c,l-c,v])
            result[symbol+' '+date] = bars
    return result

if __name__ == '__main__':
    data = prepare(pathlib.Path(sys.argv[1]))
    out = pathlib.Path(__file__).resolve().parents[1]/'js'/'practice-samples.js'
    out.write_text('// Educational replay excerpts credited to Marilux, marilux.dev. See tools/practice_samples.py.\n'
                   'export default {\n'+''.join(json.dumps(k)+':'+json.dumps(v,separators=(',',':'))+',\n'
                                            for k,v in data.items())+'};\n')
