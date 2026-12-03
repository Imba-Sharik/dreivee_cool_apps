# Промежуточный этап. Актуализация и повторная проверка этапов 0–2

**Дата:** 2 декабря 2026 г. (Asia/Yakutsk)  
**Target:** `datascients`, `HEAD = origin/master = f685f85de6590d63fa95720a8f6fd52aa9e89f9f`, ahead/behind `0/0`  
**Итог:** baseline актуализирован; ограниченные Stage 1/2 проверки повторены; продуктовая AI/E2E-оценка и переход к Stage 3 заблокированы отсутствием зависимостей, runtime, тестовых наблюдений и безопасного полного стенда.

## 1. Область и сохранность

Все изменения этого этапа находятся в `qa/`. Backend, frontend, Docker/CI, app architecture/business logic, `.env`, исходные данные и проектные dev tests не изменялись. Не устанавливались зависимости, не создавались provider calls, не запускалась production проверка; результаты прошлых экспериментов не удалялись. Git checkout/reset/merge/commit/push не выполнялись. Stage 3 не запускался.

Исторический Stage 0 baseline фиксировал локальный SHA `e4a77f17f73a88d59fc0be0c996e3623471ef712`, отстававший на 16 commits. Сейчас локальный checkout уже находится на SHA `f685f85de6590d63fa95720a8f6fd52aa9e89f9f`, совпадающем с `origin/master` (`0/0`). Между исходной точкой и текущей — 114 изменённых исходных файлов (8109 additions, 578 deletions); первичные отчёты Stage 0–2 оставлены историческими и не переписаны.

## 2. Код, API и инструменты

В текущей точке повторно проверены исходный scoring, Parquet/SQLite reader, replay/final replay, intent/смена, shift summary, wake token, URL routes, backend tests, frontend voice tests и API schema. По сравнению с исходной точкой `e4a77f1` актуальный target включает финальный replay/импорт трёх CSV; feed/session, proactive recommendation и wake-token endpoints; дополнительные ограничения scoring; расширенные deterministic command patterns и lifecycle смены; shift summary. Среди текущих маршрутов — `api/demo/feed/<uuid:session>/`, `api/demo/replay/final/`, `api/demo/recommendation/`, `api/voice/wake-token/` и replay routes. Это статическая фиксация реализации, а не утверждение о рабочем сервисе.

Фактически использованы: PowerShell/Git read-only, Node.js, существующий локальный Python venv, Notion и GitHub MCP read-only, sequential-thinking MCP, а также навыки `audit-context-building` и `coverage-analysis` как справочный контекст и `caveman-explore` для read-only сравнения репозитория. Coverage процент не выводился: инструментированный coverage здесь не собирался. Playwright не запускался из-за отсутствующей зависимости и сервиса; Figma для QA-проверки не требовалась. Зафиксированное в первоначальном Stage 0 ограничение о Python/Docker устарело частично: системного Python нет, но проектный venv работает; Docker Engine по-прежнему недоступен.

## 3. Окружение и препятствия

- Node.js `v20.19.2` доступен. `frontend/node_modules` и Playwright отсутствуют.
- Системный Python не установлен, но существующий `data/experiments/.venv/Scripts/python.exe` запускается как Python `3.14.5`; доступны PyArrow `26.0.1`, SQLite `3.50.4` и Polars. Установок не делали.
- В venv отсутствуют Django/DRF, OpenAI, psycopg и Redis client. Запуск `python -B -m unittest backend.voice.test_replay` остановился до тестов на `ModuleNotFoundError: django`.
- Docker CLI/Compose доступны, Docker Engine pipe и WSL недоступны (`Access is denied`). PostgreSQL/Redis CLI отсутствуют; проверенные порты `5432/6379/8000/8001/3000/3001` не слушали.
- Frontend `test:voice` заблокирован отсутствующим Playwright. В `test:clips` три теста прошли, один не стартовал в Node 20 из-за импорта `.ts`; отдельный `voice-assets` запуск — 3 passed. Приложение/API в браузере или локально не запускались.
- В backend/voice и backend/voice/rag найдены 133 определения `test_*` в 14 файлах; это не количество пройденных тестов. Приёмочный протокол Notion остаётся 0/40, его статус не обновлялся.

## 4. Повторные проверки и результаты

### Stage 1 — reader и backtesting

Оригинальный [`data/feed_snapshots_reader.py`](../../data/feed_snapshots_reader.py) выполнен на трёх известных 10-минутных окнах. Получено 260/167/114 строк, counts совпали с существующими компактными fixtures; повтор чтения дал те же counts. SQLite открывался в `mode=ro`, `query_only=ON`; один Parquet thread и одна запись в file cache. Максимальный измеренный RSS — 55.98 MiB. Записи источников не копировались в отчёт.

QA runner повторно обработал 541 snapshot и 9,185 кандидатских позиций: ноль data issues и ноль конфликтов shift ID. После интеграции environment guard Stage 1 был запущен ещё раз: 541 snapshot, 9,185 кандидатов, 289.287 мс, peak sampled RSS 77.57 MiB, один worker. Оригинальная функция `backend/voice/order_scoring.py:ranked_offers` сравнивалась с QA JS-портом на новом запуске: 541/541 top choice и полные ранжирования совпали, проверены 7,839 позиций, mismatch — 0. Исходная реализация выбирала результат; outcomes/final prices/status/labels не читались. Python process peak RSS — 27.504 MiB. Node runner превышает прежний ориентир 64 MiB для малого fixture-прогона.

Дополнительно выбран воспроизводимый sample по seed `20261202`: смена `17406`, дата 2025-12-02, десятиминутный отрезок, ID старых EXP-01 смен исключены. Из SQLite/Parquet прочитано 9 feed rows; SQLite индекс указал 32 кандидата. Order lookup потоково просканировал первые 77,253 строки 100 MB `orders.csv`, нашёл необходимые 35/35 order IDs и остановился; читались только `order_id`, `created_ts`, `passenger_price`, `recommended_price`, `trip_duration_s`. Outcome columns не открывались. Было 9 решений и 143 позиции, Python/JS полные ранжирования совпали 9/9. Это малая выборка одной смены без независимых меток; она не даёт статистической оценки поведения, качества, причинного эффекта или реального дохода. Потенциальный gross ₽/h — только прокси.

Сверка первого сравнительного артефакта выявила, что `exp01-original-python-compare-01.json` ошибочно схлопнул повторы timestamp, получив знаменатель 520 и статус PASS. Он сохранён, но явно superseded. Авторитетная корректная сверка — `exp01-original-python-compare-03.json`, 541 решений и полное сравнение рангов.

### Stage 2 — AI Evaluation

Повторный локальный контрактный прогон [`reval-20261202-static-ai-01`](../ai_evaluation/results/reval-20261202-static-ai-01/summary.json) проверил 200 golden кейсов и 10 внутренних примеров. Контракт валиден; 200/200 `BLOCKED`, PASS/FAIL/NOT_RUN = 0/0/0, реальных AI / mock / unit-fixture observations = 0, provider calls = 0. Все семь продуктовых уровней L1–L7 остаются `BLOCKED`. Это отсутствие исполнения, а не провал 200 кейсов. Реальные записи речи, эталонные транскрипты, фактические ответы/действия, безопасный backend runtime и разрешённые для оценки фактические наблюдения отсутствуют.

### QA helper suites и политика среды

Повторно выполнены: Stage 2 метрики/runner — 11 passed; Stage 1 scorer — 6 passed; environment guard — 6 passed. Всего **23 passed, 0 failed**. Standalone frontend `voice-assets` — 3 passed (отдельно, не входит в эти 23). Явные вызовы AI evaluation и backtesting с `--environment production` были отклонены guard до чтения fixture; это проверки политики, а не production тесты.

`qa/environment-policy.json` + `qa/environment-guard.mjs` задают ровно один worker. Production допускает только smoke, одну сессию и максимум 10 последовательных запросов; запрещает historical scan, provider calls, fault/stress и destructive операции. Продакшн не вызывался ни разу.

## 5. Актуальный статус Stage 0–2

| Этап | Результат повторной проверки | Статус |
|---|---|---|
| 0. Подготовка и аудит | Target и baseline актуализированы; branch/remote совпали; среда и блокеры зафиксированы; риск/матрица/план обновлены. | Выполнено для QA revalidation |
| 1. Backtesting | Известные данные воспроизведены и сверены с оригинальным scorer; одна независимая малая выборка проверена; labels и holdout-оценки отсутствуют. | Ограниченный smoke PASS; продуктовая/статистическая оценка не подтверждена |
| 2. AI Evaluation | Golden-контракт валиден; приложение и AI не выполнялись; реальные observations отсутствуют. | Корпус PASS; L1–L7 и 200 кейсов BLOCKED |

Статический route/source анализ и helper tests не означают, что все 40 Notion acceptance cases исполнены. Нет новых подтверждённых продуктовых дефектов: сервис не запускался. Наблюдения, ранее помеченные `NOT_REPRODUCED`, этим этапом автоматически не переведены в reproduced.

## 6. Риски и условия продолжения

Текущая проверка не доказывает актуальную работоспособность интеграционного сценария. Нужны: предоставленный безопасный backend/frontend стенд на закреплённом SHA с установленными проектными dependencies; проверка безопасного тестового пользователя/session и изоляции; сохранённые фактические event-level logs и согласованные AI prompt/intent версии; исторический набор известных команд и независимые аудио/транскрипты; заранее определённый и слепо размеченный holdout для backtesting; исправленная/одобренная стратегия для Node runner RSS, если 64 MiB является жёстким лимитом. Не подменять эти условия фиктивными метками или provider mock результатами.

**Stage 3 readiness: BLOCKED.** До его старта требуется доступный стенд на pinned SHA и согласованные входные данные/журнал для официального оценщика. Production разрешён только для отдельного минимального smoke по зафиксированной политике; текущая работа production не затрагивала.

## 7. Артефакты

- [Текущий baseline и доступность среды](../revalidation-baseline.md)
- [QA test plan](../TEST_PLAN.md) · [Roadmap](../ROADMAP.md) · [Риски](../audit/risks.md) · [Матрица требований](../audit/test-coverage.csv)
- [Повторный Stage 1 runner output](../backtesting/results/run-20261202-exp01-revalidation-02/summary.csv)
- [Оригинальный scorer parity](../revalidation/results/exp01-original-python-compare-04.json)
- [Независимая выборка](../revalidation/results/independent-2025-12-02-02.json)
- [Повторный Stage 2 output](../ai_evaluation/results/reval-20261202-static-ai-01/summary.json)
- [Политика окружения](../environment-policy.json) · [guard tests](../tests/environment-guard.test.mjs)
- Первичные отчёты Stage 0–2 и прежние результаты сохранены без переписывания/удаления.
