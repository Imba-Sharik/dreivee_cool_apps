# AI Evaluation — Stage 2

Набор проверяет качество Driveassist по требованиям и фиксированным контрактам. Runner не вызывает приложение или AI-провайдеров и не генерирует ответы ассистента.

## Состав

- `golden_dataset.jsonl` — 200 уникальных требований-ориентированных сценариев.
- `known_10_internal.jsonl` — отдельные 10 внутренних примеров, выписанные из запроса Stage 2. Сырые реплики исторического прогона и жюри не найдены; это не подтверждённая копия исторического набора.
- `build_dataset.mjs` — воспроизводимая генерация обоих корпусов.
- `runner.mjs` — сверка схемы, распределения, источника и наблюдений; строит CSV/JSON результаты, метрики, уровни и ресурсы.
- `metrics.mjs` — метрики с явными знаменателями; заблокированные случаи не входят в качество.
- `methodology.md` — метрики, правила статусов и источников.
- `tests/` — unit-проверки метрик и контракта runner.
- `results/run-20261202-static-ai-eval-04/` — первоначальный контрактный прогон, сохранён как исторический.
- `results/reval-20261202-static-ai-01/` — контрактная повторная проверка текущего checkout.
- `results/local-unlock-20261202-static-01/` — свежая проверка после разблокировки окружения: тестовый contract валиден, но live AI observations нет, поэтому 200 кейсов остаются `BLOCKED`.

## Запуск

Из корня репозитория, Node.js 20+, без установки зависимостей:

```powershell
node qa/ai_evaluation/build_dataset.mjs
node --test qa/ai_evaluation/tests/metrics.test.mjs qa/ai_evaluation/tests/runner.test.mjs
node qa/ai_evaluation/runner.mjs --run-id <new-unique-run-id>
```

Runner без входных наблюдений валидирует тестовые контракты и отмечает все кейсы как `BLOCKED`. Для дальнейшего подсчёта принимается JSONL из фактических наблюдений с `case_id`, `status`, `execution_source` (`live`, `mock`, `unit_fixture`) и evidence для `PASS`/`FAIL`. Runner проверяет ID, дубликаты, статус и свидетельство, но не запускает приложение и сам по себе не подтверждает качество evidence.

## Границы

Источники корпуса — требования, сценарии использования и статический контракт исходников, закреплённый за `f685f85de6590d63fa95720a8f6fd52aa9e89f9f`. На повторной проверке локальная ветка `datascients` совпала с `origin/master` на этом SHA (ahead/behind `0/0`). Контрактная валидность означает только пригодность набора для будущего исполнения. Она не доказывает правильность ответов AI, выполнение действий, безопасность, STT-качество или производительность.

В повторном локальном прогоне: 200 `BLOCKED`, 0 фактических AI, 0 mock и 0 unit-fixture observations, 0 provider calls. Node runner использовал один worker; 79.896 мс, sampled peak RSS около 41.8 MiB. На момент этой первоначальной повторной проверки изолированный backend runtime был недоступен. В текущей проверке Django dependencies доступны в имеющемся Docker image; Playwright package присутствует в existing node_modules, но Chromium executable отсутствует. Stage 3 не выполнялся. Подробности — в [отчёте повторной проверки](../reports/stage-00-02-revalidation.md) и [отчёте разблокировки окружения](../reports/local-qa-unlock-2026-12-02.md).

После локальной разблокировки Django suite на текущем source mount прошёл 133 теста и Node 22 `test:clips` прошёл 8 тестов. Эти test-fixture результаты не являются live AI observations. Текущий frontend/backend API proxy не связан, running backend image отличается от checkout, а Chromium отсутствует. Поэтому отдельный [unlock runner](results/local-unlock-20261202-static-01/summary.json) оставляет 200/200 cases `BLOCKED` и не подменяет приложение тестовой моделью.
