# Офлайн-оценщик Drivee

Python 3.11+ и стандартная библиотека. Команды из корня проекта в PowerShell.

```powershell
$py = 'data/experiments/.venv/Scripts/python.exe'
$f = 'qa/scoring/fixtures'
& $py -B qa/scoring/evaluator.py self-test
& $py -B qa/scoring/evaluator.py validate --log "$f/log.csv" --manifest "$f/run-manifest.json" --run-id validate-demo-02
& $py -B qa/scoring/evaluator.py evaluate --log "$f/log.csv" --manifest "$f/run-manifest.json" --labels "$f/labels.csv" --commands "$f/command-observations.jsonl" --timing "$f/timing.csv" --lifecycle "$f/order-lifecycle.csv" --run-id evaluate-demo-02
```

Пример использует искусственную фикстуру. Для собственного журнала передайте его путь и подготовьте доказательства по [методике](methodology.md). Без дополнительных файлов доступна валидация и частичный результат. Новый идентификатор сохраняет JSON и Markdown в отдельной папке `results/<origin>/<run-id>/`. Ошибка входа даёт ненулевой код выхода. Неполные доказательства дают `NOT_EVALUABLE` и пустой итог.

Журнал тестовой смены выгружается существующим интерфейсом. Для сравнения Local и Production укажите окружение в manifest. Все вычисления происходят локально после выгрузки.


Запуск с реальными измерениями скорости дополнительно принимает --acoustic. Схема и правила пары описаны в методике. Без этого файла real_ts доступен только как диагностическая задержка реального запуска.
