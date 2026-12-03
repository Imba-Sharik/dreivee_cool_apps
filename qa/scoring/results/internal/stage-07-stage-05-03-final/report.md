# Drivee / stage-07-stage-05-03-final

Origin: internal. Validation: PASS.
Rows: 4. Total: None.

| Criterion | Score | Maximum | Status | Missing |
|---|---:|---:|---|---|
| utility | None | 40 | NOT_EVALUABLE | complete labels and nonzero denominators |
| understanding | None | 20 | NOT_EVALUABLE | exactly ten command observations |
| speed | None | 20 | NOT_EVALUABLE | complete acoustic pairing ledger with at least one valid pair, labels and lifecycle evidence for promoted orders |
| unobtrusiveness | None | 20 | NOT_EVALUABLE | labels for promoted orders |

## Evidence, metrics and diagnostics

~~~json
{
  "rows": 4,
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
      "missing_pairs": 2,
      "base": null,
      "stale_orders": [],
      "stale_penalty": 0,
      "diagnostic_real_ts": {
        "n": 2,
        "mean": 5737.0,
        "median": 5737.0,
        "min": 5618,
        "max": 5856,
        "p95": 5856,
        "p99": 5856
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
      "n": 2,
      "mean": 12.0,
      "median": 12.0,
      "min": 12,
      "max": 12,
      "p95": 12,
      "p99": 12,
      "above_12": 0,
      "above_20": 0,
      "repeated_recommendations": 1,
      "bad_orders": null,
      "word_penalty": 0,
      "penalty": null,
      "formula": "max(0, 20 − bad orders − word penalty)"
    }
  },
  "total": null,
  "log_sha256": "e69b4d0a465497d9de4afa4b295707e0acfd6b3c148a06909e00dfb8edb82283",
  "validation": "PASS",
  "subtotal": null,
  "run_id": "stage-07-stage-05-03-final",
  "origin": "internal",
  "manifest": {
    "origin": "internal",
    "log_sha256": "e69b4d0a465497d9de4afa4b295707e0acfd6b3c148a06909e00dfb8edb82283",
    "environment": "local",
    "session_id": "037d2737-57c1-49de-abca-e976a1d7878e",
    "labels_complete": false
  },
  "sources": {
    "log": {
      "path": "qa\\regression\\results\\implementation-stage-05-03\\log.csv",
      "bytes": 666,
      "sha256": "e69b4d0a465497d9de4afa4b295707e0acfd6b3c148a06909e00dfb8edb82283"
    },
    "manifest": {
      "path": "qa\\regression\\results\\implementation-stage-07\\stage-05-03-manifest.json",
      "bytes": 228,
      "sha256": "084b0ed01c0c0811bb5d775d5ea7b7429352d68c3d78a675eb7c0c05143581c3"
    },
    "timing": {
      "path": "qa\\regression\\results\\implementation-stage-07\\stage-05-03-diagnostic-pairs.csv",
      "bytes": 121,
      "sha256": "faac95f18e7da8e7a00160a730ccbe0e688ac9da72925d5884cf003433558f31"
    }
  },
  "resources": {
    "wall_s": 0.003820199999609031,
    "cpu_s": 0.0,
    "peak_rss_bytes": 24797184,
    "workers": 1
  }
}
~~~
