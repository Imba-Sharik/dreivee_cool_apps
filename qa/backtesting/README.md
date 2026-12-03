# Backtesting stage 1

This isolated runner reproduces the small, pre-existing EXP-01 sample comparison using Node.js 20 built-ins. Revalidation also ran the existing Python Parquet reader and the original Python scorer from pinned checkout `f685f85de6590d63fa95720a8f6fd52aa9e89f9f`. Python is not globally installed, but the existing project-local venv at `data/experiments/.venv` works; no dependencies were installed. Docker Engine is inaccessible. No app code or source data was changed.

## Run

```powershell
node --test qa/backtesting/tests/*.test.mjs
node qa/backtesting/runner.mjs --run-id run-YYYYMMDD-exp01-smoke
```

The run id must be new: the runner refuses to overwrite an existing results folder. The three compact fixtures are pinned to `f685f85`; see `fixtures/exp01-source-manifest.json`. They are copies of known demonstration samples, not a random or held-out test set. Revalidation directly executed `backend/voice/order_scoring.py:ranked_offers`: all 541 top choices and full rankings matched the QA port across 7,839 candidate positions. A separate seed-fixed sample from 2025-12-02 compared 9 eligible decisions / 143 positions and also matched. See [`revalidation report`](../reports/stage-00-02-revalidation.md) and aggregate-only records in `qa/revalidation/results/`.

The output includes per-shift/per-strategy summary, paired comparisons, selected decisions, a seed-fixed blind labeling sheet, resource usage, dataset checksums, and leakage notes. Inputs are streamed line by line; the runner retains only these small fixtures and an order lookup per shift. It does not open the 3.35 GiB CSV archive, Parquet, SQLite or PostgreSQL.

## Latest run

The original stage smoke run was [`run-20261202-exp01-smoke-03`](results/run-20261202-exp01-smoke-03/summary.csv). It processed 541 snapshots / 9,185 candidate positions. A/C selected different IDs 392 times (72.5%); median potential gross rate was 1,050.00 vs 1,326.32 ₽/h, respectively. Median paired C−A difference from the rounded per-decision scores was 246.16 ₽/h. These reproduce the previously recorded EXP-01 values within rounding, but are not independent validation or evidence of actual driver income. D and E were identical because no driver preferences are present; D differed from C on only 2 decisions.

Tests: `node --test qa/backtesting/tests/scoring.test.mjs` — 6 passed, 0 failed. The current run's sampled peak RSS was 77.25 MiB, and elapsed time was 271.1 ms. The two successful runs had byte-identical substantive CSV/manifest/leakage outputs. These measurements describe only the tiny fixture run. The first attempted run stopped at initialization because of a manifest path error; see its [`run-error.md`](results/run-20261202-exp01-smoke/run-error.md). It was excluded from all metrics.

## Revalidation

The QA Node suite now has an environment guard. Local runner calls use one worker; any explicit production run rejects backtesting before reading fixtures. The policy permits only minimal smoke in production, but no production request was sent. The Stage 1 revalidation fixture run processed 541 snapshots / 9,185 candidates, sampled peak RSS 77.824 MiB, and took 244.235 ms. The RSS exceeds the former 64 MiB aspiration for this Node runner; it is a tiny sample measurement, not a full data benchmark.

Latest guarded local run: [`run-20261202-exp01-revalidation-02`](results/run-20261202-exp01-revalidation-02/summary.csv), 541 snapshots / 9,185 candidates, 289.287 ms, sampled peak RSS 77.57 MiB. The directly executed Python scorer comparison is [`exp01-original-python-compare-04`](../revalidation/results/exp01-original-python-compare-04.json), with exact full-ranking parity on all 541 decisions / 7,839 positions. The independent small date sample is recorded in [`independent-2025-12-02-02`](../revalidation/results/independent-2025-12-02-02.json).

The first Python comparison artifact (`exp01-original-python-compare-01.json`) is superseded: its timestamp grouping collapsed repeated timestamps, leaving an incorrect denominator of 520. The corrected full-ranking result is `exp01-original-python-compare-03.json`. The `-01` artifact is retained for audit history and must not be used as evidence.

## Scope of conclusions

The runner can check deterministic ranking differences and a potential gross-rubles-per-hour proxy. Without independent labels it reports no precision, recall, F1, missed-opportunity or false-recommendation score. Historical `recommended_price` is used only by the current policy's counteroffer ceiling. D and E both receive an empty preference mode because sample files contain no driver settings, so their equality is expected and cannot establish H2.

