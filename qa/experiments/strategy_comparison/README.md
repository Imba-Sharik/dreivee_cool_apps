# Stage 7.1

Запуск из корня проекта. Используйте новый ID для каждой независимой пары процессов.

```powershell
$py = 'data/experiments/.venv/Scripts/python.exe'
$root = 'qa/experiments/strategy_comparison'
& $py -B "$root/extract.py" --environment local --run-id stage71-replay-new
if ($LASTEXITCODE) { exit $LASTEXITCODE }
& $py -B "$root/runner.py" --environment local --run-id stage71-replay-new
& $py -B -m unittest discover -s "$root/tests" -v
```

[Методика](methodology.md) · [Итоговый отчёт](../../reports/stage-07-01-strategy-comparison.md). Прогоны 04 и 05 — итоговые. 01–03 сохранены как история разработки. После проверки защиты от будущих записей ключ случайной стратегии был привязан к уже очищенным кандидатам. Это изменило контрольные результаты E, сохранив основной C−A.
