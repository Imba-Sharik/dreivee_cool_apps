import csv
import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import analyzer as a


class Pilot(unittest.TestCase):
    def setUp(self):
        temp=tempfile.TemporaryDirectory(dir=Path(a.__file__).parent)
        self.addCleanup(temp.cleanup)
        self.path=Path(temp.name)
        self.data={name:[] for name in a.SCHEMAS}
        self.origin="synthetic_fixture"

    def run_data(self):
        (self.path/"dataset.json").write_text(json.dumps(dict(origin=self.origin,
            performance_direction="0_best_100_worst",allocation_seed=a.SEED)))
        for name,rows in self.data.items():
            with (self.path/f"{name}.csv").open("w",encoding="utf-8",newline="") as out:
                writer=csv.writer(out)
                writer.writerow(a.SCHEMAS[name])
                writer.writerows(rows)
        return a.analyze(self.path,self.origin)

    def person(self,i=1):
        p=f"S{i:02}"
        seq=a.assignments()[i-1]
        self.data["participants"].append([p,"1_3y","weekly_or_more","often","sometimes",seq,"yes"])
        return p,seq

    def task(self,p,seq,c,status="success",ms=1000,task="01"):
        period,scenario=next((str(i),s) for i,(k,s) in enumerate(a.SEQUENCES[seq],1) if k==c)
        done=status in ("success","error")
        self.data["task_results"].append([p,c,scenario,task,period,100 if status!="not_started" else "",
            ms+100 if done else "",ms if done else "",status,"select", "select" if done else "",*[0]*len(a.COUNTS)])

    def test_tlx_limits_and_performance(self):
        for value in (0,100):
            self.assertEqual(a.raw_tlx(dict.fromkeys(a.TLX,str(value)))[1],value)
        values=dict(zip(a.TLX,["0","20","40","100","60","80"]))
        raw,score=a.raw_tlx(values)
        self.assertEqual((raw["performance"],score),(100,50))
        self.assertIsNone(a.raw_tlx(values|{"effort":""})[1])
        for bad in ("-5","105","7","NaN"):
            with self.subTest(bad=bad),self.assertRaises(ValueError):
                a.raw_tlx(values|{"performance":bad})

    def test_summary_grouping_reproducibility(self):
        for i in (1,2):
            p,seq=self.person(i)
            for period,(c,_) in enumerate(a.SEQUENCES[seq],1):
                self.task(p,seq,c,ms=(1000 if c=="A" else 500)*i)
                self.data["nasa_tlx"].append([p,c,period,*[0 if c=="A" else 50]*6])
        one=self.run_data()
        self.assertEqual(one,self.run_data())
        self.assertEqual(one["pairs"]["decision_ms"]["median"],-750)
        self.assertEqual(one["pairs"]["decision_ms"]["iqr"],250)
        self.assertEqual(one["pairs"]["raw_tlx"]["n"],2)
        self.assertIsNone(one["participants"][0]["relative_raw_tlx"])
        self.assertEqual(one["real_participants"],0)

    def test_empty_and_origin(self):
        self.origin="real_observations"
        result=self.run_data()
        self.assertEqual(result["statuses"],dict(ab="NOT_EVALUABLE",tlx="NOT_EVALUABLE"))
        with self.assertRaisesRegex(ValueError,"origin"):
            a.analyze(self.path,"synthetic_fixture")
        self.person()
        with self.assertRaisesRegex(ValueError,"participant"):
            self.run_data()

    def test_unfinished_and_technical(self):
        p,seq=self.person()
        self.task(p,seq,"A",status="timeout")
        self.task(p,seq,"B",status="technical_failure")
        row=self.run_data()["participants"][0]
        self.assertIsNone(row["delta_decision_ms"])
        self.assertEqual(row["A_status_timeout"],1)
        self.assertEqual(row["B_status_technical_failure"],1)

    def test_missing_condition(self):
        p,seq=self.person()
        self.task(p,seq,"A")
        result=self.run_data()
        self.assertEqual(result["pairs"]["decision_ms"]["incomplete"],1)
        self.assertIsNone(result["participants"][0]["B_decision_ms"])

    def test_duplicate_participant(self):
        self.person()
        self.person()
        with self.assertRaisesRegex(ValueError,"duplicate"):
            self.run_data()

    def test_duplicate_task_and_negative_time(self):
        p,seq=self.person()
        self.task(p,seq,"A")
        self.task(p,seq,"A")
        with self.assertRaisesRegex(ValueError,"duplicate"):
            self.run_data()
        self.data["task_results"].pop()
        self.data["task_results"][0][7]=-1
        with self.assertRaisesRegex(ValueError,"duration_ms"):
            self.run_data()

    def test_allocation_and_period(self):
        self.assertEqual(len(set(a.assignments()[:4])),4)
        p,seq=self.person()
        self.task(p,seq,"A")
        r=self.data["task_results"][0]
        r[4]=3-int(r[4])
        with self.assertRaisesRegex(ValueError,"period"):
            self.run_data()
