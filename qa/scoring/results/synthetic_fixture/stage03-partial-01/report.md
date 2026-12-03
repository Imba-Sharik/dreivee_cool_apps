# Drivee / stage03-partial-01

Origin: synthetic_fixture. Validation: PASS.
Rows: 20. Total: None.

| Criterion | Score | Maximum | Status | Missing |
|---|---:|---:|---|---|
| utility | None | 40 | NOT_EVALUABLE | complete labels and nonzero denominators |
| understanding | None | 20 | NOT_EVALUABLE | exactly ten command observations |
| speed | None | 20 | NOT_EVALUABLE | complete acoustic pairing ledger with at least one valid pair, labels and lifecycle evidence for promoted orders |
| unobtrusiveness | None | 20 | NOT_EVALUABLE | labels for promoted orders |

## Evidence, metrics and diagnostics

~~~json
{
  "rows": 20,
  "issues": [],
  "issue_counts": {},
  "criteria": {
    "utility": {
      "maximum": 40,
      "score": null,
      "status": "NOT_EVALUABLE",
      "missing": [
        "complete labels and nonzero denominators"
      ],
      "tp": null,
      "fp": null,
      "fn": null,
      "precision": null,
      "recall": null,
      "precision_denominator": 1,
      "recall_denominator": null,
      "f1": null,
      "formula": "20 × precision + 20 × recall",
      "unknown_recommended": 1
    },
    "understanding": {
      "maximum": 20,
      "score": null,
      "status": "NOT_EVALUABLE",
      "missing": [
        "exactly ten command observations"
      ],
      "correct": 0,
      "observed": 0,
      "expected": 10,
      "formula": "2 × correct"
    },
    "speed": {
      "maximum": 20,
      "score": null,
      "status": "NOT_EVALUABLE",
      "missing": [
        "complete acoustic pairing ledger with at least one valid pair",
        "labels and lifecycle evidence for promoted orders"
      ],
      "n": 0,
      "mean": null,
      "median": null,
      "min": null,
      "max": null,
      "p95": null,
      "p99": null,
      "p50": null,
      "missing_pairs": 10,
      "base": null,
      "stale_orders": [],
      "stale_penalty": 0,
      "formula": "max(0, median bracket − 2 × stale useful orders)"
    },
    "unobtrusiveness": {
      "maximum": 20,
      "score": null,
      "status": "NOT_EVALUABLE",
      "missing": [
        "labels for promoted orders"
      ],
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
      "bad_orders": null,
      "word_penalty": 0,
      "penalty": null,
      "formula": "max(0, 20 − bad orders − word penalty)"
    }
  },
  "total": null,
  "log_sha256": "3b03bf53ff637afdedfb60c5eab1698a0e4269435f55333cddce96cdeec6a0d3",
  "validation": "PASS",
  "subtotal": 0,
  "run_id": "stage03-partial-01",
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
    }
  },
  "resources": {
    "wall_s": 0.005391200000303797,
    "cpu_s": 0.015625,
    "peak_rss_bytes": 24330240,
    "workers": 1
  }
}
~~~
