# Drivee / stage03-full-01

Origin: synthetic_fixture. Validation: PASS.
Rows: 20. Total: 100.0.

| Criterion | Score | Maximum | Status | Missing |
|---|---:|---:|---|---|
| utility | 40.0 | 40 | COMPLETE |  |
| understanding | 20 | 20 | COMPLETE |  |
| speed | 20 | 20 | COMPLETE |  |
| unobtrusiveness | 20 | 20 | COMPLETE |  |

## Evidence, metrics and diagnostics

~~~json
{
  "rows": 20,
  "issues": [],
  "issue_counts": {},
  "criteria": {
    "utility": {
      "maximum": 40,
      "score": 40.0,
      "status": "COMPLETE",
      "missing": [],
      "tp": 1,
      "fp": 0,
      "fn": 0,
      "precision": 1.0,
      "recall": 1.0,
      "precision_denominator": 1,
      "recall_denominator": 1,
      "f1": 1.0,
      "formula": "20 × precision + 20 × recall",
      "unknown_recommended": 0
    },
    "understanding": {
      "maximum": 20,
      "score": 20,
      "status": "COMPLETE",
      "missing": [],
      "correct": 10,
      "observed": 10,
      "expected": 10,
      "formula": "2 × correct"
    },
    "speed": {
      "maximum": 20,
      "score": 20,
      "status": "COMPLETE",
      "missing": [],
      "n": 10,
      "mean": 750.0,
      "median": 750.0,
      "min": 750,
      "max": 750,
      "p95": 750,
      "p99": 750,
      "p50": 750.0,
      "missing_pairs": 0,
      "base": 20,
      "stale_orders": [],
      "stale_penalty": 0,
      "formula": "max(0, median bracket − 2 × stale useful orders)"
    },
    "unobtrusiveness": {
      "maximum": 20,
      "score": 20,
      "status": "COMPLETE",
      "missing": [],
      "n": 10,
      "mean": 2.0,
      "median": 2.0,
      "min": 2,
      "max": 2,
      "p95": 2,
      "p99": 2,
      "above_12": 0,
      "above_20": 0,
      "repeated_recommendations": 9,
      "bad_orders": 0,
      "word_penalty": 0,
      "penalty": 0,
      "formula": "max(0, 20 − bad orders − word penalty)"
    }
  },
  "total": 100.0,
  "log_sha256": "3b03bf53ff637afdedfb60c5eab1698a0e4269435f55333cddce96cdeec6a0d3",
  "validation": "PASS",
  "subtotal": 100.0,
  "run_id": "stage03-full-01",
  "origin": "synthetic_fixture",
  "manifest": {
    "log_sha256": "3b03bf53ff637afdedfb60c5eab1698a0e4269435f55333cddce96cdeec6a0d3",
    "origin": "synthetic_fixture",
    "session_id": "demo",
    "app_version": "f685f85de6590d63fa95720a8f6fd52aa9e89f9f",
    "environment": "local",
    "labels_complete": true
  },
  "sources": {
    "log": {
      "path": "qa\\scoring\\fixtures\\log.csv",
      "bytes": 1705,
      "sha256": "3b03bf53ff637afdedfb60c5eab1698a0e4269435f55333cddce96cdeec6a0d3"
    },
    "manifest": {
      "path": "qa\\scoring\\fixtures\\run-manifest.json",
      "bytes": 266,
      "sha256": "b49194e11bfe9f5e30de08c4f5d165126b59845696e06a91a12909d5ffcf6aaf"
    },
    "labels": {
      "path": "qa\\scoring\\fixtures\\labels.csv",
      "bytes": 39,
      "sha256": "e6fa60ebaba9fe1c1f60152b9fb582e79f7a1157b80c01700b6ae87ffa237adf"
    },
    "commands": {
      "path": "qa\\scoring\\fixtures\\command-observations.jsonl",
      "bytes": 3616,
      "sha256": "c3f4069b003012839dfde337ef1824188ed94e142d659518d6d6330607dfeaf8"
    },
    "timing": {
      "path": "qa\\scoring\\fixtures\\timing.csv",
      "bytes": 138,
      "sha256": "f3ee0e46c04b41776b97cdc9790c381ffc53680020fb99dbe92feab748feb607"
    },
    "lifecycle": {
      "path": "qa\\scoring\\fixtures\\order-lifecycle.csv",
      "bytes": 623,
      "sha256": "0a399730acc439bb1035b663a9f2cfb8982985af82fff5c0b885df6a3babc3c6"
    }
  },
  "resources": {
    "wall_s": 0.008848800000123447,
    "cpu_s": 0.0,
    "peak_rss_bytes": 24879104,
    "workers": 1
  }
}
~~~
