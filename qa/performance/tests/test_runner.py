from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import runner as r


class Benchmark(unittest.TestCase):
    def test_percentiles_empty_and_units(self):
        self.assertIsNone(r.percentiles([])["p99_ns"])
        stat=r.percentiles([3_000_000,1_000_000,2_000_000,4_000_000])
        self.assertEqual((stat["p50_ns"],stat["p95_ns"],stat["p99_ns"]), (2_000_000,4_000_000,4_000_000))
        self.assertEqual(stat["mean_ns"]/1_000_000,2.5)

    def test_gate_thresholds(self):
        safe=dict(ws=25*r.MIB,peak_ws=29*r.MIB,available=600*r.MIB)
        warm={"ws":25*r.MIB}
        for change,now,errors,expected in [({},0,0,""),({},r.BUDGET_NS,0,"time"),
            ({"available":1},0,0,"available_ram"),({"peak_ws":33*r.MIB},0,0,"peak_ws"),
            ({"ws":34*r.MIB},0,0,"working_set_growth"),({},0,1,"error")]:
            with self.subTest(expected=expected):
                self.assertEqual(r.stop_reason(now,0,safe|change,warm,32*r.MIB,errors),expected)

    def test_counts_and_early_error(self):
        def op(i):
            if i==2:
                raise ValueError("fixture")
            return 0,"stable",{"items":1}
        fake=lambda:{"ws":10,"peak_ws":10}
        result,_=r.series(op,10,0,mem=fake,clock=lambda:10)
        self.assertEqual((result["operations"],result["errors"],result["items"]),(3,1,2))
        stopped,_=r.series(op,10,0,mem=fake,clock=lambda:r.BUDGET_NS)
        self.assertEqual((stopped["operations"],stopped["stop"]),(0,"time"))

    def test_detects_nondeterminism(self):
        op=lambda i:(0,i,{})
        result,_=r.series(op,5,0,mem=lambda:{"ws":1,"peak_ws":1},clock=lambda:0)
        self.assertEqual(result["errors"],1)
        self.assertIn("nondeterministic",result["error_details"][0])

    def test_production_no_output(self):
        path=Path(r.__file__)
        id="blocked-prod-09"
        result=subprocess.run([sys.executable,"-B",str(path),"--environment","production",
            "--mode","scorer","--run-id",id],capture_output=True,timeout=10)
        self.assertEqual(result.returncode,2)
        self.assertFalse((path.parent/"results"/id).exists())

    def test_existing_results_untouched(self):
        path=Path(r.__file__)
        with tempfile.TemporaryDirectory(dir=path.parent/"results",prefix="test-preserve-") as dst:
            marker=Path(dst)/"marker"
            marker.write_text("unchanged")
            result=subprocess.run([sys.executable,"-B",str(path),"--environment","local",
                "--mode","scorer","--run-id",Path(dst).name.lower()],capture_output=True,timeout=10)
            self.assertNotEqual(result.returncode,0)
            self.assertEqual(marker.read_text(),"unchanged")
