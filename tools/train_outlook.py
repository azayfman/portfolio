"""Trains and tests the Outlook estimates, and writes js/outlook-model.js.

Run the audit on fixed input files and compare results before replacing the model.
To retrain:
  pip install numpy duckdb scikit-learn
  python tools/train_outlook.py prices.parquet coins.json --audit report.json
Omit --audit and the report path to write a passing model.
prices.parquet: data/US/stock_prices.parquet from huggingface.co/datasets/defeatbeta/yahoo-finance-data (ODC-By)
coins.json: {"BTC": [[unix_seconds, close], ...], ...} from Coinbase daily candles

Method. For every fifth trading day, take the most traded stocks of that time (no hindsight), describe each using only
prices up to that day, and record what happened next. Testing is walk-forward: each year is predicted by a model that has
only seen outcomes from before that year. Known flaw: companies that failed are mostly missing from the source, so real
risk is somewhat higher than these figures.
"""
import json, sys, hashlib, sklearn
import duckdb, numpy as np
from pathlib import Path
from sklearn.linear_model import LinearRegression, LogisticRegression

ROOT = Path(__file__).resolve().parent.parent
FUNDS = ('SPY QQQ DIA IWM MDY VTI VOO IVV EFA EEM VEA VWO XLK XLF XLE XLV XLY XLP XLI XLU XLB XLRE XLC IWF IWD IWB IJR IJH VUG VTV '
         'RSP SMH IBB IYR VNQ SCHD SCHB VT VXUS ACWI VGT VIG VYM').split()
# Funds missing from the source that hold the same index as one above, or very nearly.
SAME = 'VOO SPLG SPYM QQQM VTI ITOT SCHB'.split()
LEVELS = np.linspace(0, 1, 101)

def table(prices):
    c = duckdb.connect(config={'threads': 2, 'memory_limit': '2GB'})
    c.sql(f"create view p as select symbol, cast(report_date as date) d, close::float c, (close*volume)::double dv from '{prices}' where close > 0")
    c.sql("create table cal as select d, row_number() over(order by d)-1 i from (select distinct d from p where symbol in ('AAPL','GE'))")
    # No full-sample liquidity or survival filter. A symbol with fewer
    # than 253 observations cannot appear in any complete training window.
    c.sql("create table k as select symbol, row_number() over(order by symbol)-1 j from (select symbol from p group by 1 having count(*) >= 253)")
    r = c.sql('select i,j,c,dv from p join cal using(d) join k using(symbol)').fetchnumpy()
    C = np.full((r['i'].max() + 1, r['j'].max() + 1), np.nan, np.float32); V = np.zeros_like(C)
    C[r['i'], r['j']] = r['c']; V[r['i'], r['j']] = r['dv']
    dates = c.sql('select d from cal order by i').fetchnumpy()['d'].astype('datetime64[D]')
    return C, V, dates, list(c.sql('select symbol from k order by j').fetchnumpy()['symbol'].astype(str))

def filled(C):
    F = C.copy()
    for i in range(1, len(F)): F[i] = np.where(np.isnan(F[i]), F[i - 1], F[i])
    return F

# ---- the features, repeated in js/outlook.js ----
vol = lambda d, n: np.log(np.clip(d[-n:].std(0) * 252 ** .5, .03, 3))
def features(w, market):  # closes, oldest first, 253 rows
    L = np.log(w); d = np.diff(L, axis=0); m = np.diff(np.log(market))
    v21, v63, mv = vol(d, 21), vol(d, 63), np.full(w.shape[1], vol(m, 21))
    return np.stack([v21, v63, mv, v63 - mv, np.clip(L[-22] - L[0], -1, 1.5), np.clip(L[-1] - L[-22], -.5, .5)], 1)
RISK, LEAN = [0, 1, 2], [3, 4, 5]

def sample(C, V, market, horizons, top, step, floor, limit):
    F, G = filled(C), filled(market[:, None])[:, 0]
    X, D, S = [], [], []
    for t in range(260, len(C) - min(horizons), step):
        w = C[t - 252:t + 1]
        if np.isnan(G[t - 252]): continue
        jumps = np.abs(np.diff(np.log(w), axis=0)).max(0)  # NaN where any day is missing
        use = np.where((w[-1] > floor) & (jumps < limit))[0]  # huge one-day jumps are mostly unadjusted splits
        use = use[np.argsort(-np.median(V[t - 62:t + 1][:, use], 0))[:top]]
        if len(use): X.append(features(w[:, use], G[t - 252:t + 1])); D.append(np.full(len(use), t)); S.append(use)
    X, D, S = map(np.concatenate, (X, D, S))
    # Missing delisting returns cannot be recovered from this source.
    # Keep last prices, but report how much this convention affects coverage.
    for h in horizons:
        known = D + h < len(C)
        missing = np.isnan(C[D[known] + h, S[known]])
        print('Missing end closes carried forward', h, int(missing.sum()), '/', len(missing))
    return X, D, [np.where(D + h < len(C), np.log(F[np.minimum(D + h, len(C) - 1), S] / F[D, S]), np.nan) for h in horizons]

def fit(X, r, scale, lean):
    size = LinearRegression().fit(X[:, RISK], np.log(np.abs(r) / scale + .02))
    z = r / (np.exp(size.predict(X[:, RISK])) * scale)
    m = {'usual': float((r > 0).mean()), 'risk': [float(size.intercept_), *map(float, size.coef_)], 'z': [float(v) for v in np.quantile(z, LEVELS)]}
    if lean:  # half way between the model and the usual rate: the full model is overconfident
        A = X[:, LEAN]; mu, sd = A.mean(0), A.std(0); g = LogisticRegression(C=.01).fit((A - mu) / sd, r > 0); w = g.coef_[0] / sd
        m['lean'] = [float(g.intercept_[0] - (w * mu).sum()), *map(float, w)]
    return m

def predict(m, X, scale):
    s = np.exp(m['risk'][0] + X[:, RISK] @ m['risk'][1:]) * scale; z = np.array(m['z'])
    below = lambda move: np.interp(np.log(1 + move) / s, z, LEVELS)
    up = np.full(len(X), m['usual'])
    if 'lean' in m: up = .5 * up + .5 / (1 + np.exp(-(m['lean'][0] + X[:, LEAN] @ m['lean'][1:])))
    return {'up': up, 'fall10': below(-.1), 'fall20': below(-.2), 'low': z[10] * s, 'high': z[90] * s}

def walk(X, D, r, years, h, scale, lean, first, rng):
    got = {k: [] for k in ('p', 'f', 'b', 'bf', 'y', 'yf', 'in', 'yr', 'd')}
    for Y in range(first, years.max() + 1):
        te = np.where((years == Y) & ~np.isnan(r))[0]
        if not len(te): continue
        tr = np.where((D + h < D[te].min()) & ~np.isnan(r))[0]
        if len(tr) < 500: continue
        if len(tr) > 200000: tr = rng.choice(tr, 200000, False)
        q = predict(fit(X[tr], r[tr], scale, lean), X[te], scale)
        for k, v in dict(p=q['up'], f=q['fall10'], b=np.full(len(te), (r[tr] > 0).mean()), bf=np.full(len(te), (r[tr] < np.log(.9)).mean()), y=r[te] > 0,
                         yf=r[te] < np.log(.9), yr=np.full(len(te), Y), d=D[te]).items(): got[k].append(v)
        got['in'].append((r[te] >= q['low']) & (r[te] <= q['high']))
    g = {k: np.concatenate(v) for k, v in got.items()}
    skill = lambda p, b, y: float(1 - ((p - y) ** 2).sum() / ((b - y) ** 2).sum())
    top = g['f'] >= np.quantile(g['f'], .9); cover = [g['in'][g['yr'] == y].mean() for y in np.unique(g['yr'])]
    return {'tested': int(len(g['p'])), 'from': int(g['yr'].min()), 'to': int(g['yr'].max()), 'upSkill': skill(g['p'], g['b'], g['y']), 'fallSkill': skill(g['f'], g['bf'], g['yf']),
            'riskiestSaid': float(g['f'][top].mean()), 'riskiestWas': float(g['yf'][top].mean()), 'fallUsual': float(g['yf'].mean()), 'inRange': float(g['in'].mean()), 'inRangeWorst': float(min(cover))}

def build(name, C, V, market, dates, horizons, year, first, lean, **how):
    X, D, R = sample(C, V, market, horizons, **how); rng = np.random.default_rng(0)
    years = dates[D].astype('datetime64[Y]').astype(int) + 1970
    model = {'horizons': [], 'riskLevels': [float(v) for v in np.quantile(X[:, 1], [.2, .8, .995])]}
    for h, r in zip(horizons, R):
        scale = (h / year) ** .5; ok = ~np.isnan(r)
        model['horizons'].append({'days': h, 'scale': scale, **fit(X[ok], r[ok], scale, lean), 'test': walk(X, D, r, years, h, scale, lean, first, rng)})
        t = model['horizons'][-1]; print(name, h, 'usual', round(t['usual'], 3), {k: round(v, 4) for k, v in t['test'].items()})
    return model

def fingerprint(filename):
    digest = hashlib.sha256()
    with open(filename, 'rb') as source:
        for block in iter(lambda: source.read(1048576), b''):
            digest.update(block)
    return digest.hexdigest()


def main(prices, coins, audit=None):
    C, V, dates, names = table(prices); spy = C[:, names.index('SPY')]; H = [21, 63, 252]
    funds = [names.index(f) for f in FUNDS if f in names]; print('funds', len(funds))
    rest = [j for j in range(len(names)) if j not in funds]
    out = {'trainedTo': str(dates[-1]), 'funds': [str(names[j]) for j in funds] + SAME}
    out['provenance'] = {'prices': fingerprint(prices), 'coins': fingerprint(coins),
                         'numpy': np.__version__, 'duckdb': duckdb.__version__, 'sklearn': sklearn.__version__}
    out['stock'] = build('stock', C[:, rest], V[:, rest], spy, dates, H, 252, 2006, True, top=1000, step=5, floor=5, limit=.7)
    out['fund'] = build('fund', C[:, funds], V[:, funds], spy, dates, H, 252, 2006, False, top=99, step=5, floor=1, limit=.35)
    raw = {k: v for k, v in json.load(open(coins)).items() if v}
    t0 = min(v[0][0] for v in raw.values()); n = (max(v[-1][0] for v in raw.values()) - t0) // 86400 + 1
    K = np.full((n, len(raw)), np.nan)
    for j, v in enumerate(raw.values()):
        for t, c in v: K[(t - t0) // 86400, j] = c
    days = np.datetime64(t0, 's').astype('datetime64[D]') + np.arange(n)
    out['crypto'] = build('crypto', K, np.ones_like(K), K[:, list(raw).index('BTC')], days, [30], 365, 2019, False, top=99, step=5, floor=0, limit=2.5)
    results = [dict(kind=k, days=h['days'], **h['test']) for k in ('stock', 'fund', 'crypto') for h in out[k]['horizons']]
    failed = [f"{t['kind']} {t['days']}" for t in results if not np.isfinite(t['fallSkill']) or t['fallSkill'] <= 0]
    if audit:
        report = dict(trainedTo=out['trainedTo'], provenance=out['provenance'], coins=sorted(raw), failed=failed, results=results)
        Path(audit).write_text(json.dumps(report, indent=2, allow_nan=False)+'\n')
    if failed:
        raise ValueError(f'{failed}: failed predeclared evaluation, declining to replace model')
    if audit:
        return
    short = lambda v: [short(x) for x in v] if isinstance(v, list) else {k: short(x) for k, x in v.items()} if isinstance(v, dict) else round(v, 4) if isinstance(v, float) else v
    (ROOT / 'js/outlook-model.js').write_text('// Written by tools/train_outlook.py. Do not edit by hand.\nexport default ' + json.dumps(short(out), separators=(',', ':')) + ';\n')
    # Worked examples, so the tests can prove the app's arithmetic matches this script's.
    rng = np.random.default_rng(5); ex = []
    for kind, sd in (('stock', .02), ('fund', .009), ('crypto', .04)):
        w = np.round(100 * np.exp(np.cumsum(rng.normal(0, sd, 253))), 4); m = np.round(100 * np.exp(np.cumsum(rng.normal(0, sd / 2, 253))), 4)
        X = features(w[:, None], m); ex.append({'kind': kind, 'closes': w.tolist(), 'market': m.tolist(), 'answers': [{k: float(v[0]) for k, v in predict(short(q), X, short(q['scale'])).items()} for q in out[kind]['horizons']]})
    (ROOT / 'test/outlook-examples.json').write_text(json.dumps(ex, separators=(',', ':')))

if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument('prices')
    parser.add_argument('coins')
    parser.add_argument('--audit', help='Save validation results without replacing the deployed model')
    main(**vars(parser.parse_args()))
