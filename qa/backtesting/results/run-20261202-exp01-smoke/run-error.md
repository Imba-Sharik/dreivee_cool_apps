# Incomplete run — not used for metrics

Run `run-20261202-exp01-smoke` stopped during initialization because the runner resolved `exp01-source-manifest.json` relative to the fixture subdirectory instead of its parent directory. No result from this folder is accepted or included in the stage 1 report. The path was corrected, and the complete authoritative run was executed separately as `run-20261202-exp01-smoke-02`. This folder is preserved for provenance; do not treat it as a valid run.
