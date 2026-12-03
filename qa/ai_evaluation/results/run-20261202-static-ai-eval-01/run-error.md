# Incomplete runner initialization

Run `run-20261202-static-ai-eval-01` wrote initial result CSVs, then stopped because the runner passed a pending `readdir` promise to `Promise.all` while computing the artifact byte count. No final resource report or completed run summary exists for this directory. Do not treat it as an evaluation result. The code was corrected and the next completed run uses a distinct run ID; this folder is preserved for provenance.
