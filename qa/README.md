# QA — Driveassist

Папка содержит независимые QA-материалы этапов 0–2 и повторную проверку. Первоначальный [baseline](audit/baseline.md) описывает состояние на момент первого аудита: тогда локальный checkout отставал от `master` на 16 коммитов. На повторной проверке checkout `datascients` и `origin/master` совпали на `f685f85de6590d63fa95720a8f6fd52aa9e89f9f` (ahead/behind `0/0`). Изменения этого этапа находятся только в `qa/`.

## Документы

- [Этап 10.1–10.2 — финальная локальная регрессия](reports/stage-10-regression.md). Релиз BLOCKED. [Сводка](reports/stage-10-team-summary.md)

- [Этап 9 — ресурсы и производительность](reports/stage-09-performance.md). Офлайн-компоненты измерены, полный стек BLOCKED.

- [Пилот A/B и Raw NASA-TLX](research/user_study/README.md). Пакет подготовлен, проведение BLOCKED до приёмки стенда.

- [Этап 7.1 — офлайн-сравнение стратегий](reports/stage-07-01-strategy-comparison.md). 10 новых смен, 594 кадра. Stage 7.2 подготовлен как протокол.

- [Этап 6 — анализ чувствительности](reports/stage-06-sensitivity.md). Локальный scorer и master проверены отдельно. Этап 5 отложен.

- [Этап 4 — сквозная проверка](reports/stage-04-e2e.md)

- [Этап 3 — оценщик Drivee](reports/stage-03-drivee-scoring.md) · [Запуск](scoring/README.md)

- [Итоговый отчёт этапа 0](reports/stage-00-audit.md)
- [Итоговый отчёт этапа 1 — backtesting](reports/stage-01-backtesting.md)
- [Итоговый отчёт этапа 2 — AI Evaluation](reports/stage-02-ai-evaluation.md)
- [Повторная проверка этапов 0–2](reports/stage-00-02-revalidation.md)
- [Краткая сводка для команды](reports/stage-00-02-team-summary.md)
- [Разблокировка локального QA-окружения](reports/local-qa-unlock-2026-12-02.md)
- [Текущий baseline и доступность среды](revalidation-baseline.md)
- [Runner, методика и результаты backtesting](backtesting/README.md)
- [AI Evaluation: корпус, методика и runner](ai_evaluation/README.md)
- [План тестирования](TEST_PLAN.md)
- [Roadmap этапов 0–10](ROADMAP.md)
- [Аудит репозитория](audit/repository-audit.md)
- [Аудит данных](audit/data-audit.md)
- [Существующие тесты](audit/existing-tests.md)
- [Покрытие требований](audit/test-coverage.csv)
- [Проверка гипотез](audit/hypothesis-matrix.csv)
- [Риски и блокеры](audit/risks.md)
- [Исходная база аудита](audit/baseline.md)

## Текущая проверка и границы

На текущем SHA проверен оригинальный Python reader на трёх известных сменах; Python `ranked_offers` и JS-порт совпали по полным ранжированиям на 541/541 решениях; дополнительно проверены 9 решений на независимом 10-минутном срезе другой даты. QA unit-набор: 23 passed. Stage 2 повторно валидировал контракт, но 200/200 golden кейсов остались `BLOCKED`, AI и provider calls — 0. Backend/frontend/runtime приёмка по-прежнему заблокирована доступностью зависимостей и стенда.

Повторная проверка не заменяет исторические отчёты. Backtest остаётся ограниченным известными фрагментами и одним малым независимым срезом без меток; показатели gross ₽/h — только потенциальный прокси. Приложение и production не запускались. Stage 3 завершён для офлайн-инструмента. Оценка приложения ожидает фактический журнал и независимые доказательства. Stage 4 выполнен частично. API проверки прошли, браузерный цикл и экспорт заблокированы.

## Stage 10.3 — актуальная локальная приёмка

На SHA 9bd4b6b поднят отдельный QA Compose. Подтверждены живые UI, API, импорт трёх CSV и завершение заказа 401. Регрессия: 240 успешных выполнений, 232 уникальных PASS, один уникальный FAIL. Приёмка частичная, релиз заблокирован. Исторический контекст выше относится к предыдущим этапам.

- [Итог Stage 10.3](reports/stage-10-03-local-acceptance.md)
- [Изолированный стенд и инструкция](acceptance/README.md)
- [40 приёмочных кейсов](acceptance/acceptance-cases.csv)
- [Матрица и реестр](audit/final-coverage.csv), [дефекты и блокеры](audit/consolidated-defects.csv)

## Stage 10.4 — голосовая приёмка

Бесплатный голосовой smoke PASS. Получена аудиодорожка, доступен штатный голосовой интерфейс. Реальный голосовой эксперимент BLOCKED до подтверждения жёсткого бюджета запросов. Внешних обращений 0. Оригинального журнала нет, оценка Drivee NOT_EVALUABLE. [Отчёт Stage 10.4](reports/stage-10-04-voice-acceptance.md)

## Перепроверка Stage 10.3–10.4

Два снимка проверены последовательно в одном QA-проекте. Master 5621d77: 138 из 141 backend-тестов. Опубликованный datascients e4a77f1: 99 backend и 13 frontend PASS, два FAIL приёмки. Ноль внешних AI-запросов, релиз и production smoke BLOCKED. [Отчёт](reports/final-acceptance-revalidation.md)

## Реализация 1/10 — единая основа

Проверенный QA target — master 5621d77. Override ждёт готовности backend и API proxy. Рабочая ветка пока на 9bd4b6b, поэтому этап 2 BLOCKED до перехода на проверенную основу. Команды перехода, результаты запуска и проверка Parquet/SQLite приведены в [отчёте этапа 1](reports/implementation-stage-01.md).

## Реализация 2/10 — изоляция сессий

Закрыт Git-блокер этапа 1. В QA подтверждены привязка сессий к браузеру, отказ для чужого UUID, восстановление Replay и идемпотентность ставки. TC-N03 и TC-F10 PASS. 147/150 backend PASS, остались три прежних сбоя. Полный объём отказов не подтверждён. [Отчёт этапа 2](reports/implementation-stage-02.md)

## Реализация 3/10 — бизнес-логика Backend

Три прежних сбоя закрыты. Backend 154/154 PASS, 8 sensitivity PASS, полное ранжирование на 541 и 594 кадрах совпало. Replay и защита сессий подтверждены. [Отчёт этапа 3](reports/implementation-stage-03.md)

## Реализация 4/10

Проверены ограниченный reader, синтетический SQL и локальный RAG. Replay исключает архивный итог и поздние документы. Backend 157/157 PASS. [Отчёт](reports/implementation-stage-04.md)

## Реализация 5/10 — голос

Ограничитель PostgreSQL проверен на MockTransport, включая попытку 16 и рестарт backend. Backend 163/163 PASS. Платный голос, акустическая задержка и log.csv ожидают отдельного прогона. [Отчёт](reports/implementation-stage-05.md)

## Stage 5.1 — ручной голосовой прогон

Бюджет и изолированный egress прошли preflight. Нет живой речи, внешних запросов 0. QA остановлен. [Инструкция](acceptance/stage-05-01-manual.md)


### Итог ручной попытки Stage 5.1

Голосовая приёмка заблокирована. Семь запросов STT вернули HTTP 503, ключи отсутствовали, бюджет закрыт с расходом 0/15. Две Replay-сессии вместо одной. Оригинальный журнал пока недоступен. Подробности в qa/regression/results/implementation-stage-05-01-live/closure.md.


Stage 6 описан в qa/reports/implementation-stage-06.md. Живой голосовой прогон Stage 5.3 сохранён отдельно.
Итог Stage 6 PARTIAL. Backend 168/168, Frontend unit 31/31, Chrome 29/33.

Stage 6.1 закрыл оставшиеся четыре браузерных сбоя. Итоговый [отчёт](reports/implementation-stage-06-01.md).

Stage 7. [Журнал, телеметрия и оценщик Drivee](reports/implementation-stage-07.md).

Stage 8. [Сопоставимые измерения WebM, голосовые фазы и ресурсы](reports/implementation-stage-08.md).

Stage 9. [Локальная приёмка, паспорт кандидата и решение о релизе](reports/implementation-stage-09.md).

Stage 9.1. [Бесплатная приёмка и список открытых кейсов](reports/implementation-stage-09-01.md).
