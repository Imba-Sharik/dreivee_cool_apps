# Этап 0. Подготовка и аудит QA — Driveassist

Дата: 2 декабря 2026 г. · Статус: **аудит и план подготовлены; переход к Stage 1 пока заблокирован фиксацией test target и независимой разметкой**.

## Краткий вывод

В Notion и удалённом `master` уже описан и частично реализован сквозной кейс финального replay: три CSV, воспроизведение смены, proactive recommendation, голосовая команда и экспорт `log.csv`. Однако локальная рабочая ветка `datascients` отстаёт от удалённого `master` на 16 коммитов и не содержит final upload/proactive endpoint. Поэтому тестирование локального стенда сегодня не подтвердит возможности актуального master. В документах разделены обе версии.

В Notion зафиксированы 40 acceptance cases и трассировка 19 требований (92 уникальные пары BR/FR/NFR–TC), но приёмочный протокол показывает **0/40 выполненными**. У master найдены backend/frontend unit- и интеграционные тесты, но в этом аудите они не запускались. Прохождение и готовность финала поэтому не подтверждены.

## Что изучено

- Проектная точка продолжения, ТЗ, архитектура MVP, интеграционный план, Data Layer, README и локальные отчёты.
- Notion home, SRS, RTM, User Stories/Acceptance Criteria, Test Cases, приёмочный протокол, метрики и Dashboard, EXP-01, симулятор/данные, водительские исследования и журнал разработки.
- Локальные routes, replay, scoring-кандидаты, demo ride, history/Parquet reader, RAG, voice, frontend и тестовые каталоги.
- Удалённая ветка master через GitHub MCP: API routes, final CSV importer, order scoring, replay, tests и frontend entry point.
- Data файлы по именам/размерам/заголовкам; без чтения больших CSV целиком.

## Использованные инструменты и доступность источников

Фактически использованы: PowerShell, `rg`, Git только для status/log/branch/check-ignore/compare локальных refs (без checkout/fetch/изменения), Notion MCP read-only, GitHub MCP read-only, `audit-context-building`/`coverage-analysis` skills были прочитаны как контекст. `coverage-analysis` относится к fuzzing instrumentation, поэтому не применялась к требованиям RTM. Sequential Thinking MCP был обнаружен, вызов не прошёл валидацию параметров. Filesystem MCP отсутствует; локальная оболочка использовалась как альтернатива. Playwright и Figma MCP доступны, но браузерный прогон и чтение макетов для этой read-only инвентаризации не потребовались. Context7 не требовался. Не запускались приложение/API, тесты, БД или платные AI-провайдеры.

Notion документы прочитаны в доступной connected workspace. GitHub MCP подтвердил private repo/default branch `master`. Нет доказательства, что локальный checkout/production совпадает с master. Подробные источники — [repository audit](../audit/repository-audit.md) и [baseline](../audit/baseline.md).

## Что уже реализовано

- **В локальном checkout:** Django/Next.js, статический демосценарий заказа и состояние поездки, голосовой STT/intent/LLM/SSE/TTS, replay заранее сконфигурированного фрагмента, историю через PostgreSQL, Parquet/SQLite reader, RAG-модули и браузерный CSV logger.
- **В удалённом master:** кроме этого — final replay endpoint, импорт трёх CSV, отдельная проактивная рекомендация, feed/session/wake маршруты, shared order scoring (base fare × время, 600 ₽/ч floor и counteroffer ceiling), расширенные регрессии replay/смены.
- **Не подтверждено кодом как завершённое:** прогноз онлайн-спроса как валидированная ML-модель, персонализированный причинный эффект, реальная интеграция заказов/пассажира Drivee, подтверждённое увеличение USH, industrial authorization, production readiness.

Реализация механизма не означает соответствия требованиям или успешной приёмки.

## Данные

Локальный `data/` содержит 7 исторических CSV, всего около 3.59 GB, включая 3,367,100,778 байт `feed_snapshots.csv`. По документации уже существуют 21 дневной Parquet файл feed snapshots, SQLite row-group index read-only и PostgreSQL schema `drivee_data` для шести остальных сущностей. Исторические закрытые поля и ставки могут стать источником leakage; финальный пакет их не содержит. Схемы, связи, формат/пропуски и вход в backtest описаны в [data audit](../audit/data-audit.md).

В Notion EXP-01 содержит 541 снимок, 9,185 позиций; два правила выбора расходятся в 392 снимках. Это сравнение алгоритмов на синтетических отрезках, без независимых меток; это не подтверждает реальную выгоду. Backtesting технически возможен, но Stage 1 требует самостоятельной разметки и temporal split без будущих данных.

## Тесты и пробелы

Master содержит backend Django тесты голосового контура, replay, исторических данных и RAG; frontend — 10 файлов Node/Playwright tests для log, voice session, retry, speech, routes. Notion зарегистрировал 40 ручных/интеграционных/нефункциональных TC. Полный каталог и ограничения покрытия — [existing tests](../audit/existing-tests.md); требование-to-test mapping — [CSV matrix](../audit/test-coverage.csv).

Критические пробелы:

1. QA target commit: локальный checkout старее master на 16 commits; на локальной ветке отсутствует финальный импорт из трёх CSV и proactive endpoint.
2. Нет подтверждённых результатов текущей приёмки: Notion — 0/40, локальные тесты не запускались в этом аудите.
3. Нет свежего финального пакета и результатов 10 неизвестных команд по одной попытке.
4. Нет независимой разметки выгодности или доступа к скрытой метке жюри; EXP-01 — не ground truth.
5. Нужны leakage-проверка, проверка deadline/stale offer и сквозной export свежего `log.csv`.
6. H3 требует отдельного наблюдения с водителями; H4 — реального сопоставимого пилота; оба утверждения не доказываются AI benchmark или симулятором.

## Гипотезы

H1 — offline temporal backtest против fare-only baseline и blind internal labels; потенциальный gross ₽/h не выдавать за реальный доход. H2 — preference/no-preference сравнение с базовым score invariant. H3 — command E2E, задержка и ошибочные мутации плюс стационарное исследование с водителями/NASA-TLX. H4 — matched real shifts с primary metric Useful Supply Hours и safety guardrails. Матрица методов и evidence: [hypothesis matrix](../audit/hypothesis-matrix.csv).

Официальные 40/20/20/20 и точные штрафы из ТЗ записаны в [repository audit](../audit/repository-audit.md), отдельно от продуктовых гипотез и внутренней метки. Тайминг оценивается по `real_ts`; прежние локальные latency results не равны fresh acceptance.

## Созданные файлы

Все изменения ограничены `qa/`:

- `README.md`, `TEST_PLAN.md`, `ROADMAP.md`
- `audit/baseline.md`, `repository-audit.md`, `data-audit.md`, `existing-tests.md`, `test-coverage.csv`, `hypothesis-matrix.csv`, `risks.md`
- `reports/stage-00-audit.md`

Новые зависимости не понадобились; `qa/requirements.txt` и пустые каталоги следующих этапов не создавались.

## Проверки и результат

- До правок: локальное Git worktree чистое, ветка `datascients`, HEAD зафиксирован; `qa/` отсутствовала.
- После правок: `git status --short --untracked-files=all` показал ровно 11 новых файлов, все под `qa/`; изменённых файлов вне `qa/` нет. HEAD остался `e4a77f1`. В 11 QA-файлах нет строк с пробелами в конце. CSV валидированы по полям: матрица покрытия — 19 строк × 12 колонок; матрица гипотез — 4 строки × 9 колонок. `git diff --check` не вывел проблем (неотслеживаемые QA-файлы дополнительно прошли отдельную проверку whitespace).
- Не запускать/не объявлять пройденными тесты: этап 0 составлял инвентаризацию, test suite не запускался.
- Исходные данные, база, backend, frontend, Docker/CI, `.env`, Notion и GitHub не изменялись.

## Готовность к Stage 1

**Не готово без условий.** Перед backtest команда должна выбрать актуальный commit, соответствующий запланированному демо; обеспечить независимые слепые labels и изолированные fixtures; согласовать metric/threshold и time split. После этого Stage 1 можно выполнять на ограниченных выборках. Stage 1 в рамках данного отчёта не начинался. H4 пока не может быть принят без реального пилота.

## Источники проекта

- Локально: `docs/project-context.md`, `docs/drivee-case.md`, `docs/architecture.md`, `docs/api-integration.md`, `docs/drivee-data-layer.md`, `data/README.md`.
- Notion: [project home](https://app.notion.com/p/4266cda1001f81cfa73eeb45076ed7bf), [SRS](https://app.notion.com/p/4296cda1001f81b1ab06dfd6459cd692), [RTM](https://app.notion.com/p/4296cda1001f81fe9aeece22962e6b22), [test cases](https://app.notion.com/p/4296cda1001f8126992eeb3acb587212), [metrics/testing](https://app.notion.com/p/4266cda1001f81e9a7f8c2a301315fc0), [acceptance protocol](https://app.notion.com/p/4296cda1001f8161ac9dc51efe9f09e1), [EXP-01](https://app.notion.com/p/4296cda1001f81a78cd4f2d80e1aa076), [driver study](https://app.notion.com/p/4286cda1001f81c29cdcc689d30c6026), [shift simulator](https://app.notion.com/p/4266cda1001f8155ab96e363900f80b1).
- GitHub master at `f685f85`: [routes](https://github.com/NocarDvanSiegfried/dreivee_cool_apps/blob/f685f85de6590d63fa95720a8f6fd52aa9e89f9f/backend/config/urls.py), [final replay importer](https://github.com/NocarDvanSiegfried/dreivee_cool_apps/blob/f685f85de6590d63fa95720a8f6fd52aa9e89f9f/backend/voice/final_replay.py), [scoring](https://github.com/NocarDvanSiegfried/dreivee_cool_apps/blob/f685f85de6590d63fa95720a8f6fd52aa9e89f9f/backend/voice/order_scoring.py), [replay tests](https://github.com/NocarDvanSiegfried/dreivee_cool_apps/blob/f685f85de6590d63fa95720a8f6fd52aa9e89f9f/backend/voice/test_replay.py).

