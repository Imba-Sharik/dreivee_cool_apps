# Leakage and data checks

- Algorithm commit is pinned to master f685f85de6590d63fa95720a8f6fd52aa9e89f9f.
- Decision feature allowlist: ts, order_ids, pickup_m, created_ts, passenger_price, recommended_price, trip_duration_s.
- Forbidden feature headers observed: 0. Closed outcomes are not projected into candidate objects.
- Future-created candidate positions rejected: 0.
- Position-list length mismatches: 0; missing order positions: 0.
- Exact same-time duplicate frames skipped: 0. Repeated snapshots at different times remain separate decision moments but are clustered by shift for interpretation.
- Distinct shift IDs: PASS; cross-shift order ID overlap: 0.
- Temporal split: NOT RUN. The three known fragments are all marked exploratory; no calibration or holdout set is claimed.
- Prefix invariance: covered by deterministic test cases in tests/scoring.test.mjs; no future snapshot is passed into a per-event selector.
- Stale/deadline availability: NOT EVALUATED. These EXP-01 fixtures omit smart notifications and do not provide an independent live-state oracle.
- Precision/recall/F1 and missed-opportunity rate: NOT AVAILABLE without independent human labels.
