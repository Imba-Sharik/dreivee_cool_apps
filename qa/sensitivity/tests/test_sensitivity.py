import itertools
from pathlib import Path
import sys
import unittest

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import runner as r


class ScorerProperties(unittest.TestCase):
    def test_numeric_grid(self):
        for fare,pickup,trip in itertools.product(range(100,801,25),range(0,12),range(1,32,3)):
            candidate = r.order(fare,pickup,trip)
            score = r.oracle(candidate)
            got = r.S.offer_terms(candidate,{},None)
            self.assertEqual(got, (float(score),fare) if score>=600 else None)
            for changed,direction in [(r.order(fare+1,pickup,trip),1),
                                      (r.order(fare,pickup+1,trip),-1),
                                      (r.order(fare,pickup,trip+1),-1)]:
                other = r.S.offer_terms(changed,{},None)
                self.assertGreaterEqual(direction*((other or (0,))[0]-(got or (0,))[0]),0)

    def test_preferences_and_invariant(self):
        for mode,order,expected in r.preferences():
            terms=r.S.offer_terms(order,mode,r.S.work_area.DRIVER_START)
            self.assertEqual(bool(terms),expected)
            if terms:
                self.assertEqual(terms[0],float(r.oracle(order)))
                self.assertLessEqual(terms[1],order["counter_limit"])

    def test_counteroffer_cap(self):
        self.assertEqual(r.S.counter_limit(301,0),346)
        self.assertEqual(r.S.counter_limit(301,315),315)
        self.assertEqual(r.S.counter_limit(301,900),346)
        candidate=r.order(301)
        terms=r.S.offer_terms(candidate,{"min_fare":346},None)
        self.assertEqual(terms,(722.4,346))
        self.assertIsNone(r.S.offer_terms(candidate,{"min_fare":347},None))

    def test_floor(self):
        for fare,expected in [(599,False),(600,True),(601,True)]:
            self.assertEqual(bool(r.S.offer_terms(r.order(fare,0,60),{},None)),expected)

    def test_irrelevant_fields(self):
        candidate = r.order()
        self.assertEqual(r.S.offer_terms(candidate,{},None),
                         r.S.offer_terms(candidate | {"pickup_m":99999,"noise":"ignored"},{},None))

    def test_rank_and_reproducibility(self):
        candidates={"b":r.order(),"a":r.order(),"c":r.order(240)}
        before=r.S.ranked_offers(candidates,candidates,{},None)
        self.assertEqual([x[0] for x in before],["b","a"])
        self.assertEqual(before,r.S.ranked_offers(candidates,candidates,{},None))
        self.assertEqual(r.S.ranked_offers(candidates,candidates,{"max_pickup":4},None),[])
        self.assertEqual(r.S.ranked_offers([],candidates,{},None),[])

    def test_dismissed_notice(self):
        state={"visible":["a","b"],"feed_ids":["a"],"orders":{"b":{"notification_expires_at_ms":5}},
               "dismissed_notices":{"b":5}}
        self.assertEqual(r.S.available_order_ids(state),["a"])

    def test_destination_zone_contract(self):
        if not hasattr(r.S,"matches_destination_zone"):
            self.skipTest("destination_zone is not supported on local checkout")
        candidates={"a":r.order() | {"dropoff_area":"29"},"b":r.order(500) | {"dropoff_area":30}}
        self.assertEqual(r.S.ranked_offers(candidates,candidates,{},None,destination_zone=29),
                         [("a",720,300)])
