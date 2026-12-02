# Единый офлайн-прогон

Из корня проекта в PowerShell.

```powershell
& data/experiments/.venv/Scripts/python.exe -B qa/regression/run_regression.py --environment local --run-id final-local-new
```

Девять запусков последовательно. Sensitivity выполняется на двух версиях. Таймаут 45 с на набор. Код выхода и логи сохраняются в новой папке; сбой отдельного набора не прерывает независимые тесты. `--only drivee` запускает отдельный повтор через штатный self-test. Коды выхода среды и измеренные попытки остаются в истории. Peak WS родительского процесса Node/Volta не охватывает дочерние процессы, поэтому для сравнения памяти использовать профильные Stage 9 результаты.

Контейнерные тесты требуют отдельного локального допуска и изоляции. Для Django источники voice/config/replay fixtures монтируются read-only; NAME и TEST.NAME указывают на уникальную заранее проверенную QA-базу, провайдерские ключи пусты, Channels in-memory, `django test voice --parallel 1 --noinput`. Для frontend использован существующий Node 22 image с `--network none` и read-only исходниками; `node --test --test-concurrency=1` по файлам `frontend/tests/*.mjs`. Состояние стенда и ограничения зафиксированы в [отчёте](../reports/stage-10-regression.md).
