from datetime import datetime, timezone
import unittest
from tools.check_feeds import check


class FeedTests(unittest.TestCase):
    def test_feed_staleness_and_split_revisions(self):
        now = datetime(2025, 1, 1, tzinfo=timezone.utc)
        day = int(now.timestamp() / 86400)
        news = dict(made=now.isoformat(), items=[{}])
        screen = dict(stocks=[{}], days=[day], spy=[200])
        spy = dict(d=[day-1,1], p=[195,200])
        self.assertEqual(check(news,screen,spy,now), [])
        news['made'] = '2024-12-01T12:00:00Z'
        spy['p'][-1] = 250
        self.assertEqual(len(check(news,screen,spy,now)), 2)
