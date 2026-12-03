# Performance QA

Запуск из корня проекта в Windows. Каждый режим запускается отдельным процессом и только последовательно.

```powershell
$py = 'data/experiments/.venv/Scripts/python.exe'
foreach ($mode in 'scorer','reader','cycle','rag') {
  & $py -B qa/performance/runner.py --environment local --mode $mode --run-id "s9-$mode-new"
  if ($LASTEXITCODE) { exit $LASTEXITCODE }
}
& $py -B -m unittest discover -s qa/performance/tests -v
```

[Методика](methodology.md) · [Отчёт](../reports/stage-09-performance.md). Итоговые прогоны — 03 и 04. Смотрите gate в summary. Рабочий набор, private commit и количество дескрипторов сохраняются по контрольным точкам. Не запускайте следующий процесс до завершения предыдущего. Для воспроизведения нужны существующие SQLite/Parquet и компактная проекция Stage 7.1. Максимальные задержки и P99 при малом n трактуются описательно.

Stage 8 переиспользует reader runner с --reader-long 100 для серий 10/100 и повторных повреждённых файлов. --reader-long без аргумента также пробует до 1000 чтений блоками по 100, прекращая запуск по существующему resource gate. WebM harness webm.mjs измеряет одну подготовку из существующего frontend-aligned контейнера. Паспорт, команды и результаты приведены в отчёте Stage 8.
