"""Stress-test the Outlook method on later dates AND different symbols.

Use the same source snapshots as train_outlook.py. Fit only on earlier
outcomes, exclude the entire test cohort from fitting and freeze weights.
Neither this script nor a poor result changes deployed weights. All reported
cases are historical. Cross-sectional outcomes still share market exposure.
"""
import argparse
import hashlib
import json
from pathlib import Path

import numpy as np
from train_outlook import FUNDS, table, fingerprint, features, fit, predict


def holdout(kind, names):
    # Stable across symbol ordering and time. Keep benchmarks in training.
    if kind == 'fund':
        return np.isin(names, ['IWM', 'VTV'])
    return np.array([s != 'BTC' and hashlib.sha256(str(s).encode()).digest()[0] < 51 for s in names])


def windows(close, volume, market, indices, floor, limit, top):
    for t in indices:
        window, benchmark = close[t-252:t+1], market[t-252:t+1]
        if not np.isfinite(benchmark).all():
            continue
        valid = (window[-1] > floor) & (np.abs(np.diff(np.log(window), axis=0)).max(0) < limit)
        use = np.where(valid)[0]
        if not len(use):
            continue
        liquidity = np.median(volume[t-62:t+1, use], axis=0)
        use = use[np.argsort(-liquidity, kind='stable')[:top]]
        yield t, use, features(window[:, use], benchmark)


def metrics(q, returns, up, fall):
    def skill(probability, baseline, actual):
        error = float(np.mean((actual - probability) ** 2))
        reference = float(np.mean((actual - baseline) ** 2))
        return {'brier': error, 'baselineBrier': reference, 'skill': 1 - error/reference if reference else None}
    return {'n':len(returns),
            'rise':skill(q['up'], up, returns > 0),
            'down10':skill(q['fall10'], fall, returns <= np.log(.9)),
            'coverage':float(np.mean((q['low'] <= returns) & (returns <= q['high'])))}


def evaluate(kind, names, close, volume, market, dates, cutoff, rules):
    mask = holdout(kind, names)
    cut = int(dates.searchsorted(np.datetime64(cutoff)))
    horizons = [30] if kind == 'crypto' else [21, 63, 252]
    annual = 365 if kind == 'crypto' else 252
    assert not set(np.array(names)[mask]).intersection(np.array(names)[~mask])
    train = close[:, ~mask]
    observations = list(windows(train, volume[:, ~mask], market, range(260, cut - min(horizons), 5), *rules))
    D = np.concatenate([np.full(len(use), t) for t, use, _ in observations])
    S = np.concatenate([use for _, use, _ in observations])
    X = np.concatenate([x for _, _, x in observations])
    rng = np.random.default_rng(702)
    results = []
    for h in horizons:
        # Purge every training window whose endpoint could reach the test period.
        eligible = np.where(D + h < cut)[0]
        eligible = eligible[np.isfinite(train[D[eligible]+h, S[eligible]])]
        if len(eligible) > 200000:
            eligible = rng.choice(eligible, 200000, replace=False)
        t, j = D[eligible], S[eligible]
        assert t.max() + h < cut
        y = np.log(train[t+h, j] / train[t, j])
        scale = (h/annual)**.5
        coeff = fit(X[eligible], y, scale, kind == 'stock')
        q, returns, symbols, starts = [], [], set(), []
        # One common start per block, with no overlap of future returns.
        # Liquidity is ranked across all names before selecting test symbols.
        for d, ids, x in windows(close, volume, market, range(cut, len(dates)-h, h), *rules):
            chosen = mask[ids]
            if not chosen.any():
                continue
            ids = ids[chosen]
            symbols.update(ids)
            starts.append(str(dates[d]))
            q.append(predict(coeff, x[chosen], scale))
            returns.append(np.log(close[d+h, ids]/close[d, ids]))
        predicted = {k:np.concatenate([v[k] for v in q]) for k in q[0]}
        actual = np.concatenate(returns)
        known = np.isfinite(actual)
        base = (float(np.mean(y>0)), float(np.mean(y<=np.log(.9))))
        results.append({
            'kind':kind, 'days':h, 'fittedCases':len(y), 'lastFitOutcome':str(dates[t.max()+h]),
            'firstStart':starts[0], 'lastStart':starts[-1], 'startDates':len(starts),
            'symbols':len(symbols), 'missing':int((~known).sum()),
            'observed':metrics({k:v[known] for k,v in predicted.items()}, actual[known], *base),
            'missingAsTotalLoss':metrics(predicted, np.where(known, actual, -np.inf), *base)
        })
    return results


def main(prices, coins, output):
    c, v, dates, names = table(prices)
    funds = np.isin(names,FUNDS)
    market = c[:, names.index('SPY')]
    results = []
    for kind, chosen, rules in [('stock',~funds,(5,.7,1000)), ('fund',funds,(1,.35,99))]:
        results.extend(evaluate(kind, np.array(names)[chosen], c[:,chosen], v[:,chosen], market,
                                dates, '2019-01-01', rules))
    data = json.loads(Path(coins).read_text())
    origin = min(a[0][0] for a in data.values())
    length = (max(a[-1][0] for a in data.values()) - origin)//86400 + 1
    prices_coin = np.full((length,len(data)),np.nan)
    for j, rows in enumerate(data.values()):
        for t, price in rows:
            prices_coin[(t-origin)//86400,j] = price
    days = np.datetime64(origin,'s').astype('datetime64[D]') + np.arange(length)
    results.extend(evaluate('crypto', list(data), prices_coin, np.ones_like(prices_coin),
                            prices_coin[:,list(data).index('BTC')],days,'2022-01-01',(0,2.5,99)))
    report = {'prices': fingerprint(prices), 'coins':fingerprint(coins),
              'scope':'Historical holdout by symbol and date. Not a prospective trial of the deployed weights.',
              'results':results}
    write_report(report, output)


def write_report(report, output):
    text = json.dumps(report, indent=2, allow_nan=False)
    if Path(output).suffix == '.js':
        text = '// Generated by tools/validate_outlook.py\nexport default ' + text + ';'
    Path(output).write_text(text+'\n')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    for name in ('prices','coins','output'):
        parser.add_argument(name)
    main(**vars(parser.parse_args()))
