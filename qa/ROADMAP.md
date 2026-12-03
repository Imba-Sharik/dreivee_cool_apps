# Roadmap QA: этапы 0–10

Повторная проверка от 2 декабря 2026 закрепила target `f685f85de6590d63fa95720a8f6fd52aa9e89f9f` (локальный `HEAD` = `origin/master`, `0/0`). Этапы 1 и 2 повторены только в ограниченном объёме; продуктовая AI/E2E-оценка заблокирована. Офлайн-оценщик Stage 3 реализован и проверен на синтетических журналах. Этап 4 выполнен частично, этап 5 отложен, этап 6 выполнен в офлайн-режиме, этап 7.1 выполнен, материалы 7.2 и 8 подготовлены, проведение заблокировано до приёмки стенда, офлайн-часть этапа 9 завершена, локальные этапы 10.1–10.2 выполнены, 10.3 заблокирован. См. [повторный отчёт](reports/stage-00-02-revalidation.md). Численные targets, кроме официальной сетки Drivee, следует устанавливать до оценки, не подбирать по результату.

| Этап / приоритет | Цель и гипотезы / требования | Данные и метод | Инструменты и метрики | Успех / ограничения и риски | Зависимости / артефакты |
|---|---|---|---|---|---|
| 0. Подготовка и аудит / P0 | Установить target кода, данных, тестов; H1–H4, BR/FR/NFR | Git refs, проектная документация, инвентаризация окружения, ограниченная read-only проверка | Git, PowerShell, Node/Python local venv, Notion/GitHub MCP; baseline и риски | Текущий target совпал: `HEAD = origin/master`, `0/0`; scope изменений — `qa/`. Первый baseline сохранён исторически. | [Повторный отчёт](reports/stage-00-02-revalidation.md), [baseline](revalidation-baseline.md) |
| 1. Backtesting / P0 | Проверить ranking baseline, H1/H2; FR-01/02, BR-01..04 | 541 известное решение EXP-01 плюс seed-fixed 9 решений на одной независимой смене другой даты; без labels | Node runner, оригинальный Python scorer parity, original feed reader; gross ₽/h proxy | 541/541 полных ранжирований совпали; 9/9 независимых решений совпали. Оценка качества/дохода, precision/recall, H2 и причинный эффект не установлены; выборка мала и не размечена. | `backtesting/results/run-20261202-exp01-revalidation-01/`, `revalidation/results/`, [отчёт](reports/stage-00-02-revalidation.md) |
| 2. AI Evaluation / P0 | Проверить фактическое действие/ответ, H3; FR-04/07, BR-05/07, NFR-01/02 | Golden 200 и 10 внутренних кейсов; фактический runtime/наблюдения недоступны | Node corpus/metric runner; текущий прогон и тесты guard | Контракт PASS; 200/200 `BLOCKED`, все L1–L7 остаются `BLOCKED`, provider calls 0. 10 внутренних реплик не подтверждены как исторический набор. Фактическая AI-оценка ожидает безопасный runtime и наблюдения. | [`отчёт Stage 2`](reports/stage-02-ai-evaluation.md), [повторный отчёт](reports/stage-00-02-revalidation.md), `ai_evaluation/` |
| 3. Автоматический оценщик Drivee / P0 | Воспроизводимо считать критерии официального `log.csv` | Финальный log schema и internal labels отдельно; тесты boundary для каждого порога | Python stdlib CSV/parser; баллы 40/20/20/20, latency median, stale penalty, phrase penalties | Формулы совпадают с локальным ТЗ; проверены UTF-8, кавычки, реальные timestamps, пустые поля и граничные значения. Правило tie-break документировано. Hidden utility label не имитировать. | 16 тестов PASS. [Отчёт Stage 3](reports/stage-03-drivee-scoring.md). Фактическая оценка ожидает журнал и доказательства. |
| 4. End-to-End / P0 | Убедиться, что upload→feed→prompt→command→state→export работает; FR-03..06, NFR-01..04 | Синтетическая новая смена в изолированной среде; 3 CSV; целевой browser/mic; voice API mocks и отдельный real-provider run | Django test server + browser automation/Playwright; state transition, API, CSV diff, full latency/log timestamps | 10–15 мин смена; команда по одному разу, верная ставка/заказ, свежесть, чистый session, 7 колонок `log.csv`. Результат оценивать по фактическому состоянию. | 11 точечных тестов PASS. UI/API 404, экспорт BLOCKED. [Отчёт Stage 4](reports/stage-04-e2e.md) |
| 5. Fault Injection / P1 | Поведение на ошибках внешних/внутренних компонентов; H3, NFR-01/02/04 | Изолированные mocks: STT/LLM/TTS timeout/5xx, network reset, mic deny, stale revision, Redis/DB unavailable | Unit/API fault mocks; fallback availability, retry/idempotency, no-action, recovery, logs | Ручной путь доступен, повтор не дублирует action, нет ложной команды; только nonprod. | Отложен до изолированного сквозного стенда |
| 6. Sensitivity Analysis / P1 | Устойчивость выбора к fare, pickup, trip time, preferences/threshold; H1/H2 | Синтетическая матрица и ограниченный исторический slice, диапазоны утверждены до прогона | Existing order scoring; rank flips, monotonicity, decision boundary, top-k stability | Объяснимые границы, отсутствие unit/scale ошибки и неизменности score от preferences; не настраивать на hidden labels. | Local и master проверены. 15 PASS, 1 NOT_APPLICABLE. [Отчёт Stage 6](reports/stage-06-sensitivity.md) |
| 7.1. Offline Strategy Comparison / P1 | H1/H2 на новых лентах | 10 смен, 5 дат, два режима | Оригинальный Python scorer | 20 PASS, парная медиана по сменам +110,87 ₽/ч, H4 открыта | [Отчёт](reports/stage-07-01-strategy-comparison.md) |
| 7.2. User Study / P1 | Сравнить assistance vs control для выбора/принятия и последующего пилота, H2–H4 | Counterbalanced paired task на одинаковых replay; затем matched real shifts при согласовании | Randomized/counterbalanced scenario sequence; decision time, correct choices, acceptance, overrides, safe outcomes; real pilot USH | Предзарегистрировать primary metric/guardrails/sample; показать uncertainty. Симулятор не доказывает causal effect на реальные смены. | Пакет готов, проведение BLOCKED. [Отчёт 7.2](reports/stage-07-02-user-study.md) |
| 8. NASA-TLX / P1 | Измерить субъективную нагрузку и perceived control, H3 | Наблюдение с 3–5 exploratory drivers и последовательное увеличение sample; только остановленный simulator, не в движущемся авто | Raw/NASA-TLX, task time, screen interaction, errors, interview notes | Показать распределения и n; не обобщать малую удобную выборку, не утверждать безопасность/снижение аварий. | Анкета и анализатор готовы, измерение BLOCKED. [Отчёт 8](reports/stage-08-nasa-tlx.md) |
| 9. Resource & Performance Testing / P2 | Ограниченный предел dev/staging ресурсов и очередей; технические NFR | Синтетические данные, известный профиль, постепенное ограничение времени/RAM/concurrency | Local/staging only; RSS, p50/p95/p99, errors, backpressure, queue depth, recovery | Нет неконтролируемого роста памяти/ошибок на заранее заданном диапазоне; production не тестировать. | Офлайн PASS, полный стек BLOCKED. [Отчёт 9](reports/stage-09-performance.md) |
| 10. Regression + итоговый audit / P2 | Проверить весь выпускной commit и evidences | Все 40 Notion TC + trace matrix + fresh final pack and fresh log; H1–H4 status | Backend/frontend automation, manual protocol, scorer, Git SHA comparison | Все P0 pass либо оформлены блокеры/accepted gaps; ноль неподтверждённых claims; все raw artefacts привязаны к SHA. | 10.1–10.2 проведены. 10.3 BLOCKED до релизного стенда. [Отчёт](reports/stage-10-regression.md) |

## Stage 10.3 — актуальный статус

| Этап | Результат | Доказательства |
|---|---|---|
| 5. Fault Injection | PARTIAL. Изолированные HTTP и моки проверены. Отказы провайдера и полное восстановление остаются открыты | [Stage 5](reports/stage-05-fault-injection.md) |
| 10.3. Final Local Acceptance | Изолированный стенд PASS, backend FAIL, E2E PARTIAL, Release BLOCKED. 40 кейсов сверены, полных PASS 0. Stage 11 не начат | [Stage 10.3](reports/stage-10-03-local-acceptance.md) |

## Stage 10.4 — Voice Acceptance & Drivee Evaluation

Smoke PASS, голосовые команды BLOCKED до проверки жёсткого ограничения провайдерского трафика. Drivee NOT_EVALUABLE, Release BLOCKED. [Stage 10.4](reports/stage-10-04-voice-acceptance.md)

## Перепроверка Stage 10.3–10.4

Повторная приёмка разделена по Git-деревьям master и datascients. На каждом подтверждён один полный PASS. Блокеры релиза, голосового прогона и оригинального экспорта остаются открыты. [Фактические результаты](reports/final-acceptance-revalidation.md)

## Реализация 1/10 — синхронизация

QA smoke и миграции на master PASS. Data Layer и Hybrid RAG сохранены в выбранном дереве. Рабочую ветку переводит пользователь по командам из [отчёта](reports/implementation-stage-01.md). Этап 2 BLOCKED до подтверждения SHA.

## Реализация 2/10 — Backend security

Изоляция сессий, идемпотентность и миграция проверены локально. Полный контур отказов и production TLS не запускались. Этап 3 не начат. [Отчёт этапа 2](reports/implementation-stage-02.md)

## Реализация 3/10 — Backend

Backend готов к этапу 4. Географическое сопоставление остаётся отдельной задачей. Этап 4 не начат. [Отчёт](reports/implementation-stage-03.md)

## Реализация 4/10 — данные и RAG

Локальный контур проверен. Независимый прогноз и исходный RAG benchmark остаются ограничениями доказательной базы. Этап 5 не начат. [Отчёт](reports/implementation-stage-04.md)

## Реализация 5/10 — голосовой контур

Локальные проверки бюджета и прогрева PASS. Реальная голосовая приёмка PENDING. Этап 6 не начат. [Отчёт](reports/implementation-stage-05.md)

## Stage 5.1 — голосовой эксперимент

Preflight PASS, живой голос ожидает ручного прогона. Этап 6 не начат. [Инструкция](acceptance/stage-05-01-manual.md)


### Итог ручной попытки Stage 5.1

Голосовая приёмка заблокирована. Семь запросов STT вернули HTTP 503, ключи отсутствовали, бюджет закрыт с расходом 0/15. Две Replay-сессии вместо одной. Оригинальный журнал пока недоступен. Подробности в qa/regression/results/implementation-stage-05-01-live/closure.md.


Stage 6 учитывает локальную регрессию. Этап 7 требует отдельного указания.
Реализация Stage 6 PARTIAL. До полного закрытия остаются четыре браузерных кейса.

Stage 6.1 PASS. Этап 6 закрыт после Chrome 34/34, Backend 168/168 и Frontend unit 31/31. Этап 7 ожидает отдельного указания.

Stage 7. Локальная регрессия Backend 168/168, Frontend unit 35/35, Chrome 35/35, evaluator 17/17. Официальная оценка Stage 5.3 NOT_EVALUABLE.

Stage 8. Локальный контур прошёл Backend 168/168, Frontend unit 36/36 и Chrome 37/37. Подготовка WebM 1 МиБ ускорена с 0,592 до 0,026 мс по p50. Акустическая задержка NOT_MEASURED. Расширенный Reader остановлен порогом памяти после 600 запросов. [Отчёт](reports/implementation-stage-08.md)

Stage 9. Регрессия Backend 168/168, Frontend unit 36/36 и Chrome 37/37. Ручное локальное демо CONDITIONAL GO. Полный голос, официальная оценка и production NO-GO. Этап 10 ожидает отдельного указания. [Отчёт](reports/implementation-stage-09.md).

Stage 9.1. 9 PASS, 8 BLOCKED, 23 NOT_RUN. Stage 9.2 и этап 10 требуют отдельного указания. [Отчёт](reports/implementation-stage-09-01.md).

Stage 9.2. Голосовой прогон остановлен после внеплановых загрузок. Бюджет закрыт 7/15. Акустика NOT_MEASURED, официальная оценка NOT_EVALUABLE. [Отчёт](reports/implementation-stage-09-02.md).

Stage 9.3. Локальный ручной и текстовый контур GO, демонстрационный MVP CONDITIONAL GO. Полный голос, финальная оценка и production NO-GO. Этап 10 ожидает отдельного указания. [Итоговый отчёт](reports/implementation-stage-09-03.md).

### Этап 10.1 — отложенные проверки интеграции

- На изолированном стенде подготовки production подключить исторический PostgreSQL-архив только для чтения. Повторить четыре пропущенных Chrome-сценария по смене 65266: переезд после заказа 54077 кнопкой и голосом, переезд после заказа 411236 и запрос спроса по зонам с поиском по пути.
- Выполнить локальную проверку диктора с утверждёнными WAV через SPEAKER_TEST_WAV_DIR. До прогона результат остаётся SKIP.
- Профилировать CPU и RAM при холодной загрузке моделей, повторном распознавании, проверке диктора и нескольких голосов. Снять пиковую и установившуюся память, CPU-время и задержку на целевой конфигурации.
