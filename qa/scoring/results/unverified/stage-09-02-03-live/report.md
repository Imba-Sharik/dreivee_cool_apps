# Drivee / stage-09-02-03-live

Origin: unverified. Validation: PASS.
Rows: 6. Total: None.

| Criterion | Score | Maximum | Status | Missing |
|---|---:|---:|---|---|
| utility | None | 40 | NOT_EVALUABLE | complete labels and nonzero denominators |
| understanding | None | 20 | NOT_EVALUABLE | exactly ten command observations |
| speed | None | 20 | NOT_EVALUABLE | complete acoustic pairing ledger with at least one valid pair, labels and lifecycle evidence for promoted orders |
| unobtrusiveness | None | 20 | NOT_EVALUABLE | labels for promoted orders |

## Evidence, metrics and diagnostics

~~~json
{
  "rows": 6,
  "issues": [
    {
      "severity": "INFO",
      "code": "SESSION_UNVERIFIABLE",
      "row": null,
      "detail": null
    }
  ],
  "issue_counts": {
    "INFO": 1
  },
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
      "missing_pairs": 3,
      "base": null,
      "stale_orders": [],
      "stale_penalty": 0,
      "diagnostic_real_ts": {
        "n": 0,
        "mean": null,
        "median": null,
        "min": null,
        "max": null,
        "p95": null,
        "p99": null
      },
      "formula": "max(0, median bracket − 2 × stale useful orders)"
    },
    "unobtrusiveness": {
      "maximum": 20,
      "score": null,
      "status": "NOT_EVALUABLE",
      "missing": [
        "labels for promoted orders"
      ],
      "n": 3,
      "mean": 6.666666666666667,
      "median": 5.0,
      "min": 3,
      "max": 12,
      "p95": 12,
      "p99": 12,
      "above_12": 0,
      "above_20": 0,
      "repeated_recommendations": 0,
      "bad_orders": null,
      "word_penalty": 0,
      "penalty": null,
      "formula": "max(0, 20 − bad orders − word penalty)"
    }
  },
  "total": null,
  "log_sha256": "3e8ce40a5126c10ce64f7e5d7b78bd4fbb02564bcc0f12bc284cb9ea3cc8cbb2",
  "validation": "PASS",
  "subtotal": null,
  "run_id": "stage-09-02-03-live",
  "origin": "unverified",
  "manifest": {},
  "sources": {
    "log": {
      "path": "qa\\regression\\results\\implementation-stage-09-02-03\\live-log.csv",
      "bytes": 732,
      "sha256": "3e8ce40a5126c10ce64f7e5d7b78bd4fbb02564bcc0f12bc284cb9ea3cc8cbb2"
    }
  },
  "resources": {
    "wall_s": 0.005442699999548495,
    "cpu_s": 0.0,
    "peak_rss_bytes": 24821760,
    "workers": 1
  }
}
~~~
