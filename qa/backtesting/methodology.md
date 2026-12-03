# Методика backtest (версия 1)

## Target and source

Target algorithm: GitHub `master` commit `f685f85de6590d63fa95720a8f6fd52aa9e89f9f`, file `backend/voice/order_scoring.py`; source blob SHA is in `fixtures/exp01-source-manifest.json`. The mathematical policy was ported only for offline comparison. It has not been run as Python code. The local checkout remains at `e4a77f1` and was not changed.

The smoke corpus consists of three existing 10-minute samples (`34176`, `65266`, `70736`) fetched read-only from that commit. Selection was fixed before rerun because these are the prior EXP-01 fixtures. They are used as a known reproduction set only; no holdout claim is made. Each snapshot is one decision-time observation. Repeated snapshots within a shift are correlated; descriptive summaries are reported per shift and no snapshot-level confidence interval or significance claim is calculated.

## Decision-time projection and validity

Inputs used: snapshot `ts`, `order_ids`, positional `pickup_m`; order `order_id`, `created_ts`, `passenger_price`, `trip_duration_s`, `recommended_price`. `from_zone`/`to_zone` are retained only in the blind sheet; the scoring functions do not use them. No notification, bid outcome, final price, cancellation timestamp, finished status, future snapshot, shift outcome or driver earning is read. A candidate is retained when it is listed in the current snapshot, its order row exists, `created_ts <= snapshot ts`, fare and duration are positive, and pickup metres are non-negative. A malformed position list rejects the whole frame; duplicate order IDs in one frame count once. Exact duplicate frames at the same timestamp are counted and skipped.

The smoke fixtures omit closed outcome fields. The runner performs a source-header forbidden-column check and uses an explicit feature allowlist. Prefix invariance and feature availability also have small automated tests in `tests/`. The sample corpus cannot verify notification expiry or order disappearance between snapshots because it omits smart notifications and supplies no independent event-state oracle.

## Policies compared

All policies receive the same candidate set and timestamp:

| Policy | Selection |
|---|---|
| A: highest fare | Highest original passenger price; tie → lowest numeric order ID. |
| B: shortest pickup | Lowest straight-line pickup metres from current feed; tie → lowest numeric order ID. Road-route pickup time is unavailable in this sample. |
| C: price/time analytic | Maximize `fare × 60 / (pickup_minutes + trip_minutes)`, where `pickup_minutes=max(1,ceil(pickup_m/333))`, `trip_minutes=max(1,ceil(trip_duration_s/60))`; tie → lowest numeric order ID. This is the EXP-01 analytical heuristic, not a Drivee label or model oracle. |
| D: current policy, no-preference mode | Port of `order_scoring.ranked_offers`: original-fare gross hourly rate, 600 ₽/h floor, passenger fare plus counteroffer ceiling, pickup/work-area eligibility; choose the highest rate, retaining feed order for exact ties. No work-area or pickup preferences are applied. |
| E: current policy without personalization | Same empty preference mode and policy as D. The historical fragments have no driver preference settings; therefore D/E are identical on this corpus. |

The 333 m/min conversion is a pre-existing EXP-01 heuristic, not an observed traffic speed. For D, `counter_limit(fare,recommended_price)` follows the pinned source: ceiling `fare*115//100`, limited to `recommended_price` only when that value exceeds fare. A raised minimum bid never changes base hourly score. The source algorithm's geographic `home_direction` cannot be reconstructed on these historical rows: `replay_order` sets pickup/dropoff points to null, while the work-area predicate requires both points. This is a separate gap to resolve before claiming personalized archive replay is evaluated.

## Outcomes and metrics

Available outcome: deterministic chosen candidate, abstention, original fare, pickup and trip attributes, and potential gross fare/hour proxy for the selected order. Coverage and abstention denominator is valid decision snapshots. Selected-only fare, pickup and proxy statistics exclude abstentions and state their selected count. Strategy difference is the share of all same snapshots whose chosen IDs differ, counting abstention as a decision distinct from a recommendation.

Precision, recall, F1, precision/recall@K, false recommendation, missed opportunity and Cohen's kappa are `not available` until two independent raters label blind cases. No zeros are substituted. Actual completed-trip revenue, income per shift, Useful Supply Hours and causal impact are not estimated from this smoke test.

## Sampling, labels and success criteria

Seed `20261202` produces 10 blind candidate-set cases per source shift for expert rubric calibration only; source shift IDs, order IDs and policy outputs are hidden in that sheet. It is not a representative holdout. Two independent raters and adjudication are needed before accuracy metrics. The annotation rubric defines information and fields; economic attractiveness thresholds must be agreed before rating and must not be copied from C/D scoring. Cohen's kappa is only reported after both raters complete the same categorical labels.

No numerical acceptance threshold is fitted to the smoke data. The reproduction check is that A/C decision counts and score summaries agree with the previously documented EXP-01 result (allowing only source-version or filtering differences, which must be investigated). Any performance claim requires a larger temporal and shift-disjoint sample, fixed independently labeled data, and version-pinned policy.

