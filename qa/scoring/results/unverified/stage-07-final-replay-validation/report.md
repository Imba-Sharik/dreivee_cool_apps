# Drivee / stage-07-final-replay-validation

Origin: unverified. Validation: PASS.
Rows: 5. Total: None.

| Criterion | Score | Maximum | Status | Missing |
|---|---:|---:|---|---|

## Evidence, metrics and diagnostics

~~~json
{
  "rows": 5,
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
  "criteria": {},
  "total": null,
  "log_sha256": "c49e458dda7abd3b799b181528f94e96ef1be2b03822fcfc9eea94087f0fd7fb",
  "validation": "PASS",
  "run_id": "stage-07-final-replay-validation",
  "origin": "unverified",
  "manifest": {},
  "sources": {
    "log": {
      "path": "qa\\regression\\results\\implementation-stage-07\\final-replay-log.csv",
      "bytes": 701,
      "sha256": "c49e458dda7abd3b799b181528f94e96ef1be2b03822fcfc9eea94087f0fd7fb"
    }
  },
  "resources": {
    "wall_s": 0.0232220000034431,
    "cpu_s": 0.0,
    "peak_rss_bytes": 24858624,
    "workers": 1
  }
}
~~~
