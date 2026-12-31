"""Run from the repository root with python -m unittest discover -s test."""
import unittest

from tools.publish_market import eps_growth, indicators, relative_strength


class ScreenTests(unittest.TestCase):
    def test_prices_and_volume_exclude_today_from_the_reference(self):
        closes = [10.] * 199 + [12.]
        screen = indicators(closes, [11.] * 20 + [13.], [100] * 20 + [200])
        self.assertEqual(screen['averages'], [10.1, 10.04, 10.01])
        self.assertEqual(screen['high'], 11.)
        self.assertEqual(screen['level'], 13.)
        self.assertEqual(screen['volume'], 2.)
        outlier=indicators(closes,[11.]*21,[100]*19+[5000,250])
        self.assertEqual(outlier['medianVolumeRatio'],2.5)
        self.assertLess(outlier['volume'],1)
        self.assertEqual(len(screen['closes']), 22)
        self.assertIsNone(indicators(closes[:-1], [10.] * 21, [10] * 21))
        self.assertIsNone(indicators(closes, [10.] * 21, [10] * 20 + [0]))

    def test_wilder_rsi_handles_flat_and_directional_prices(self):
        self.assertEqual(relative_strength([10] * 200), [50] * 6)
        self.assertEqual(relative_strength(list(range(200))), [100] * 6)
        self.assertEqual(relative_strength(list(reversed(range(200)))), [0] * 6)
        self.assertAlmostEqual(relative_strength([10, 11] * 7 + [10, 11])[-1], 53.57142857)

    def test_eps_coverage_and_fiscal_periods(self):
        reports = [(100, 2.), (190, 4.), (465, 3.)]
        self.assertEqual(eps_growth(reports, 540, 0), [465, 50.])
        self.assertIsNone(eps_growth(reports, 540, 300))
        self.assertIsNone(eps_growth(reports, 740, 0))
        self.assertIsNone(eps_growth([(100, -1.), (465, 1.)], 540, 0))
        self.assertIsNone(eps_growth(reports[1:], 540, 0))

    def test_old_months_keep_true_ohlc_and_recent_sessions_stay_separate(self):
        import json
        import pathlib
        import tempfile
        import duckdb
        from tools.publish_market import number, publish_bars

        # Most rows exercise the daily history. The first month includes
        # extremes that are absent from both its opening and closing days.
        with tempfile.TemporaryDirectory() as folder:
            root = pathlib.Path(folder)
            (root / 's').mkdir()
            prices = """(select 'SPY' symbol, report_date, o as open, h as high, l as low, c as close, 123 as volume
                from (values ('2020-12-01',1,2,1,1), ('2020-12-02',8,10,6,9),
                  ('2020-12-03',9,15,4,13), ('2020-12-04',13,14,8,11),
                  ('2020-12-05',10,8,9,7)) v(report_date, o, h, l, c)
                union all select 'SPY', cast(date '2021-01-01' + i::integer as varchar), 20,22,18,21,125
                from range(100) r(i))"""
            try:
                publish_bars(root, prices, {'SPY': '2020-12-02'}, '2026-01-02')
                bars = json.loads((root / 's' / 'SPY.bars.json').read_text())
                self.assertEqual(len(bars), 100)  # invalid December range omitted
                self.assertEqual(bars[0], [number('2021-01-01'), 21, 20, 22, 18, number('2021-01-01'), 125])
                duckdb.execute('drop table since')
                publish_bars(root, prices.replace('10,8,9,7', '11,12,8,10'), {'SPY': '2020-12-02'}, '2026-01-02')
                bars = json.loads((root / 's' / 'SPY.bars.json').read_text())
                self.assertEqual(bars[0], [number('2020-12-05'), 10, 8, 15, 4, number('2020-12-02'), 492])
            finally:
                duckdb.execute('drop table if exists since')

    def test_separate_ownership_filings(self):
        from tools.publish_market import report_details
        rows = [['4', d, 2, str(d), None] for d in range(20, 10, -1)]
        rows += [['SC 13D/A', 11, 2, 'a', None], ['4', 9, 2, 'b', None]]
        result = report_details(rows, {}, 10, True)
        self.assertNotIn('forms', result)
        self.assertEqual([r[1] for r in result['ownership']], [20, 19, 18, 17, 16, 11])

    def test_filings_match_fiscal_year_and_skip_prior_tickers_and_non_usd(self):
        from tools.publish_market import report_details
        forms = [['10-Q', 950, 2, 'a', 910], ['10-K', 850, 2, 'b', 800]]
        statements = {804: {'total_revenue': 200, 'net_income': -25}, 439: {'total_revenue': 100}}
        result = report_details(forms, statements, 0, True)
        self.assertEqual(result['annual']['prior'],100)
        self.assertEqual(result['annual']['net_income'],-25)
        self.assertNotIn('prior',report_details(forms,statements,500,True)['annual'])
        self.assertNotIn('annual',report_details(forms,statements,0,False))
        self.assertNotIn('annual',report_details(forms,{815:statements[804]},0,True))
        self.assertEqual(report_details(forms,statements,960,True),{})

class FactorHistoryTests(unittest.TestCase):
    def test_require_two_dated_annual_filings_for_growth(self):
        from tools.publish_market import factor_history
        forms = [['10-K', 850, 1, '', 800], ['10-K', 500, 1, '', 435]]
        values = {802: {'diluted_eps': 2}, 435: {'diluted_eps': 1}}
        self.assertEqual(factor_history(forms, values, 0)[0]['prevEPS'], 1)
        self.assertIsNone(factor_history(forms, values, 500)[0]['prevEPS'])
        self.assertIsNone(factor_history(forms[:1], values, 0)[0]['prevEPS'])
        self.assertEqual(factor_history(forms, {**values, 799: {}}, 500), [])
