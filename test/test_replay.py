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

    def test_weekend_or_entry_date_response_prevents_entry(self):
        friday = next(d for d in self.days[25:] if datetime.date.fromisoformat(d).weekday()==4)
        lead = (friday, *self.first[1:])
        for delay in [1, 2, 3, 4]:
            date = (datetime.date.fromisoformat(friday)+datetime.timedelta(days=delay)).isoformat()
            response = (date, 'ABC', 'Deal · Alpha', 'denial')
            row = paper_trades([lead,response],self.days,self.prices)[0]
            if delay <= 3:
                self.assertEqual(row['skip'],'beforeEntry')
            else:
                self.assertEqual(row['reason'],'denial')
                self.assertGreater(row['exit'],row['entry'])

    def test_exit_comparison_includes_timeouts_and_costs_reduce_hits(self):
        response=(self.days[27],'ABC','Deal · Alpha','announcement')
        row=paper_trades([self.first,response],self.days,self.prices)[0]
        stats=summary([dict(row,move=.001,spy=0,fixed=.03),
                       dict(row,move=.02,spy=0,fixed=.02,reason='timeout')])
        self.assertEqual(stats['comparable'],2)
        self.assertEqual(stats['strategy'],.0105)
        self.assertEqual(stats['hold'],.025)
        self.assertEqual(stats['matched'],1)
        self.assertEqual(stats['netHits']['0'],2)
        self.assertEqual(stats['netHits']['10'],1)
