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
