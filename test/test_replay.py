import datetime
import unittest

from tools.replay_rumors import paper_trades, summary


class ReplayTests(unittest.TestCase):
    def setUp(self):
        start = datetime.date(2025, 5, 1)
        self.days = [(start+datetime.timedelta(days=i)).isoformat() for i in range(91)
                     if (start+datetime.timedelta(days=i)).weekday()<5]
        self.prices = {s:{d:(100+i,20000) for i,d in enumerate(self.days)} for s in ['ABC','SPY']}
        self.first = (self.days[25],'ABC','Deal · Alpha','rumor')

    def test_reaction_after_report_and_matched_exit(self):
        response = (self.days[27],'ABC','Deal · Alpha','announcement')
        other = (self.days[26],'ABC','Deal · Beta','denial')
        results = paper_trades([response, self.first, other, self.first],self.days,self.prices)
        self.assertEqual(len(results),1)
        row=results[0]
        self.assertEqual(row['entry'],self.days[26])
        self.assertEqual(row['exit'],self.days[28])
        self.assertEqual(row['move'],128/126-1)
        self.assertEqual(row['fixed'],131/126-1)
        stats=summary(results)
        self.assertEqual(stats['matched'],1)
        self.assertEqual(stats['dayExcess'],0)
        self.assertEqual(stats['better'],0)

    def test_unordered_same_day_conflict_and_missing_exits(self):
        news=(*self.first[:3],'denial')
        self.assertEqual(paper_trades([self.first,news],self.days,self.prices)[0]['skip'],'sameDay')
        del self.prices['ABC'][self.days[31]]
        self.assertEqual(paper_trades([self.first],self.days,self.prices)[0]['skip'],'missing')
        self.assertEqual(paper_trades([self.first],self.days[:31],self.prices)[0]['skip'],'pending')

    def test_filter_uses_only_earlier_turnover_and_price(self):
        self.prices['ABC'][self.days[25]]=(1,1)
        row=paper_trades([self.first],self.days,self.prices)[0]
        self.assertEqual(row['reason'],'timeout')
        self.prices['ABC'][self.days[24]]=(1,1)
        self.assertEqual(paper_trades([self.first],self.days,self.prices)[0]['skip'],'thin')
