# Drivee / stage03-scale-01

Origin: synthetic_fixture. Validation: PASS.
Rows: 30000. Total: None.

| Criterion | Score | Maximum | Status | Missing |
|---|---:|---:|---|---|
| utility | None | 40 | NOT_EVALUABLE | complete labels and nonzero denominators |
| understanding | None | 20 | NOT_EVALUABLE | exactly ten command observations |
| speed | None | 20 | NOT_EVALUABLE | complete acoustic pairing ledger with at least one valid pair |
| unobtrusiveness | 20 | 20 | COMPLETE |  |

## Evidence, metrics and diagnostics

~~~json
{
  "rows": 30000,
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
      "precision_denominator": 0,
      "recall_denominator": null,
      "f1": null,
      "formula": "20 × precision + 20 × recall",
      "unknown_recommended": 0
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
        "complete acoustic pairing ledger with at least one valid pair"
      ],
      "n": 0,
      "mean": null,
      "median": null,
      "min": null,
      "max": null,
      "p95": null,
      "p99": null,
      "p50": null,
      "missing_pairs": 0,
      "base": null,
      "stale_orders": [],
      "stale_penalty": 0,
      "formula": "max(0, median bracket − 2 × stale useful orders)"
    },
    "unobtrusiveness": {
      "maximum": 20,
      "score": 20,
      "status": "COMPLETE",
      "missing": [],
      "n": 30000,
      "mean": 2.0,
      "median": 2.0,
      "min": 2,
      "max": 2,
      "p95": 2,
      "p99": 2,
      "above_12": 0,
      "above_20": 0,
      "repeated_recommendations": 0,
      "bad_orders": 0,
      "word_penalty": 0,
      "penalty": 0,
      "formula": "max(0, 20 − bad orders − word penalty)"
    }
  },
  "total": null,
  "log_sha256": "2f016b2d60ac0696daf5b233d6a807f73ca54311e496400b16c319d2af7c4c13",
  "validation": "PASS",
  "subtotal": 20,
  "run_id": "stage03-scale-01",
  "origin": "synthetic_fixture",
  "manifest": {
    "origin": "synthetic_fixture",
    "log_sha256": "2f016b2d60ac0696daf5b233d6a807f73ca54311e496400b16c319d2af7c4c13",
    "session_id": "scale",
    "environment": "local",
    "app_version": "f685f85de6590d63fa95720a8f6fd52aa9e89f9f"
  },
  "sources": {
    "log": {
      "path": "qa\\scoring\\fixtures\\scale-log.csv",
      "bytes": 2340045,
      "sha256": "2f016b2d60ac0696daf5b233d6a807f73ca54311e496400b16c319d2af7c4c13"
    },
    "manifest": {
      "path": "qa\\scoring\\fixtures\\scale-manifest.json",
      "bytes": 219,
      "sha256": "fdd9342fe0f79ce2db7f53c617e8eb0d62357b6a5d75e73a805a4aed829d4152"
    }
  },
  "resources": {
    "wall_s": 0.17570200000045588,
    "cpu_s": 0.15625,
    "peak_rss_bytes": 24588288,
    "workers": 1
  }
}
~~~
