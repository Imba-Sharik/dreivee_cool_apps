from collections import Counter
import csv
from pathlib import Path
import subprocess
import sys
import unittest

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import runner as r
from extract import sample, EXCLUDED


class Comparison(unittest.TestCase):
    def test_equal_input_and_ties(self):
        item=dict(fare=500,pickup_m=300,pickup_minutes=1,trip_minutes=10,counter_limit=575)
        pool={"z":item.copy(),"a":item.copy()}
        before=dict(pool)
        choice=r.choose(pool,"key")
        self.assertEqual(choice,r.choose(pool,"key"))
        self.assertEqual([choice[k] for k in "ABCD"],["z"]*4)
        self.assertIn(choice["E"],pool)
        self.assertEqual(pool,before)

    def test_abstention_pair(self):
        self.assertTrue(all(v is None for v in r.choose({},"none").values()))
        no=r.paired([None],[None])
        self.assertIsNone(no["difference_mean"])
        self.assertEqual(no["agreement"],1)
        pair=r.paired([("x",700),None,("z",900)],[("y",500),("a",900),None])
        self.assertEqual((pair["joint"],pair["difference_median"],pair["relative_median"]),(1,200,.4))
        self.assertEqual((pair["target_only"],pair["baseline_only"]),(1,1))
        with self.assertRaises(ValueError):
            r.paired([None],[])

    def test_prefix_and_leakage(self):
        o={"created":"2025-12-01 01:00:00","fare":400,"cap":460,"secs":180,"from":"1","to":"2"}
        src={"a":o,"future":o|{"created":"2025-12-01 01:01:00","fare":9000}}
        flags=Counter()
        before=r.candidates([("a",20)],src,o["created"],flags)
        after=r.candidates([("a",20),("future",10),("a",30)],src,o["created"],flags)
        self.assertEqual(before,after)
        first=r.frame_key("shift",o["created"],"policy",before)
        second=r.frame_key("shift",o["created"],"policy",after)
        self.assertEqual(first,second)
        self.assertEqual(r.choose(before,first),r.choose(after,second))
        self.assertEqual(flags,{"future_order":1,"duplicate_positions":1})

    def test_sampling_no_leakage(self):
        index={f"2025-12-{day:02}":set() for day in range(1,22)}
        rows=[]
        for i,day in enumerate(index):
            for k in range(3):
                key=f"{i}-{k}"
                index[day].update({key,"17406"})
                rows.append(dict(shift_id=key,driver_id=key,shift_start=day+" 10:00:00",shift_end=day+" 11:00:00"))
                rows.append(dict(shift_id="17406",driver_id="same",shift_start=day+" 10:00:00",shift_end=day+" 11:00:00"))
        windows=sample(index,rows)
        self.assertEqual(windows,sample(index,reversed(rows)))
        self.assertEqual(len(windows),10)
        self.assertTrue(EXCLUDED.isdisjoint(w["shift"] for w in windows))
        self.assertEqual(len({w["date"] for w in windows}),5)

    def test_production_rejected(self):
        for name in ("extract","runner"):
            result=subprocess.run([sys.executable,"-B",str(Path(r.__file__).with_name(name+".py")),
                                   "--environment","production","--run-id","blocked-prod"],capture_output=True)
            self.assertEqual(result.returncode,2)
        self.assertFalse(Path(r.__file__).with_name("results").joinpath("blocked-prod").exists())

    def test_exp01_original_control(self):
        sys.path.insert(0,str(r.ROOT/"qa/sensitivity"))
        # Explicit name avoids the same module name used by Stage 7.1.
        import importlib.util
        spec=importlib.util.spec_from_file_location("sensitivity_control",r.ROOT/"qa/sensitivity/runner.py")
        stage6=importlib.util.module_from_spec(spec)
        spec.loader.exec_module(stage6)
        stage6.S=r.scorer
        a,c=[],[]
        for key,pool in stage6.historical():
            result=r.choose(pool,key)
            a.append(r.gross(pool[result["A"]]))
            c.append(r.gross(pool[result["C"]]))
        self.assertEqual(len(a),541)
        self.assertAlmostEqual(r.median(a),1050)
        self.assertAlmostEqual(r.median(c),1326.3157894736842)
