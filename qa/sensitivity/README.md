# Sensitivity Analysis

Из корня проекта в PowerShell. Каждый запуск получает новую папку. Версия master закреплена в `master-manifest.json`.

```powershell
$py = 'data/experiments/.venv/Scripts/python.exe'
& $py -B qa/sensitivity/runner.py --version local --environment local --run-id sensitivity-local-new
& $py -B qa/sensitivity/runner.py --version master --environment local --run-id sensitivity-master-new
& $py -B -c "import sys,unittest; sys.path.insert(0,'qa/sensitivity'); import runner; runner.load_scorer(sys.argv[1]); sys.exit(not unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.discover('qa/sensitivity/tests')).wasSuccessful())" master
```

Команда тестов принимает `local` или `master`. Отчёт и результаты — [Stage 6](../reports/stage-06-sensitivity.md).
