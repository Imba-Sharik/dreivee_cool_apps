# Текущий baseline повторной проверки

Дата: 2 декабря 2026 г. · Часовой пояс: Asia/Yakutsk

## Target и область изменений

- Ветка: `datascients`.
- Локальный `HEAD` и `origin/master`: `f685f85de6590d63fa95720a8f6fd52aa9e89f9f`; ahead/behind: `0/0`.
- Историческая точка первого аудита: `e4a77f17f73a88d59fc0be0c996e3623471ef712`. Между ней и текущим SHA — 114 изменённых файлов (8109 additions, 578 deletions); из-за этого прежнее утверждение о target, отстающем на 16 commits, относится только к первоначальному аудиту.
- Все созданные и изменённые в этой повторной проверке файлы находятся под `qa/`. Исторические результаты не удалялись. Рабочие файлы backend, frontend, Docker/CI, конфигурация приложения и исходные данные не изменялись.

## Повторно изученный кодовый срез

Сверены `backend/voice/order_scoring.py:ranked_offers`, `data/feed_snapshots_reader.py`, replay/final replay, `demo_intent.py`, shift summary, wake token, URL routes, соответствующие backend tests, frontend voice tests и API schema. По сравнению с исходной локальной точкой `e4a77f1` актуальный target содержит обработку финального replay/импорта трёх CSV, feed/session и proactive recommendation endpoints, wake-token endpoint, ограничения scoring, расширенные команды и lifecycle смены и shift summary. Маршруты в текущем API включают `api/demo/feed/<uuid:session>/`, `api/demo/replay/final/`, `api/demo/recommendation/`, `api/voice/wake-token/` и существующие replay routes. Это статическая фиксация кода, не успешный API/E2E прогон.

## Доступность среды

| Компонент | Наблюдение при повторной проверке |
|---|---|
| Node.js | v20.19.2 доступен; системные QA runner suites запускаются без установки пакетов. |
| Python | Системные Python installation недоступны (`py -0p` пуст); существующий `data/experiments/.venv/Scripts/python.exe` запускается как Python 3.14.5. В нём доступны PyArrow 26.0.1, SQLite 3.50.4 и Polars. |
| Backend dependencies | Django/DRF, OpenAI, psycopg и Redis client в этом venv отсутствуют. Backend unittest остановился до исполнения тестов на `ModuleNotFoundError: django`. |
| Frontend | `frontend/node_modules` и Playwright отсутствуют. `test:voice` заблокирован отсутствующим Playwright; `test:clips` — один успешный файл и один тест не запускается в Node 20 из-за импорта `.ts` без поддерживаемого loader. Standalone `voice-assets` — 3 passed. |
| Docker / services | Docker CLI и Compose есть, но Docker Engine недоступен из-за access denied к Docker Desktop pipe; WSL также возвращает access denied. Проверенные локальные порты 5432/6379/8000/8001/3000/3001 не слушали; PostgreSQL и Redis CLI отсутствуют. |
| Historical data | Использованы существующий SQLite/Parquet reader и ограниченный ранний поиск только по нужным order IDs. Весь 3.36 GB feed CSV не читался; SQLite/Parquet источники использовались read-only. |
| External services | Внешние/provider вызовы: 0. Приложение и production не запускались. |

## Текущие проверочные результаты

- Оригинальный `data/feed_snapshots_reader.py`: три известных окна дали 260, 167 и 114 строк — совпали с компактными fixture counts; SQLite подключён в `mode=ro`, `query_only=ON`, один Parquet thread. Повторный запуск подтвердил counts. Максимальный sampled RSS: 55.98 MiB.
- Реальная Python реализация `backend/voice/order_scoring.py:ranked_offers` против QA JS-порта: 541/541 top choice и полное ранжирование совпали, 7,839 позиций; 0 mismatch. Сверено на прогоне runner после добавления guard (`exp01-original-python-compare-04.json`). Сравнение не читало outcomes/labels. Python процесс peak RSS: 27.504 MiB.
- Независимая выборка: seed `20261202`, смена `17406` от 2025-12-02, десятиминутное окно, исключены ID EXP-01. Использованы 9 решений / 143 позиции, полное Python–JS ранжирование совпало. Выборка мала; меток нет. В потенциальном gross ₽/h прокси стратегия D/E совпала с C; это не фактический доход.
- Stage 1 runner на известных фрагментах после интеграции guard: 541 snapshot / 9,185 кандидатов, 0 data issues, 0 shift ID overlaps; sampled peak RSS 77.57 MiB, 289.287 ms, один worker. Runner превышает бывшую ориентировочную границу 64 MiB в этом малом запуске.
- Stage 2 повторная валидация: 200 golden кейсов и 10 внутренних примеров валидны по контракту; 200/200 `BLOCKED`, PASS/FAIL/NOT_RUN = 0/0/0, 0 AI, mock, fixture-only observations и provider calls.
- QA suite: метрики/Stage 2 — 11 passed; Stage 1 scorer — 6 passed; production/local guard — 6 passed; всего 23 passed, 0 failed.
- В backend/voice и backend/voice/rag найдены 133 определения `test_*` в 14 файлах; наличие определений не равно запуску. Django-зависимость отсутствует, поэтому набор не исполнялся.

## Безопасность запусков

`qa/environment-policy.json` и `qa/environment-guard.mjs` задают один worker для локальных QA suites. Production guard разрешает только smoke: одна сессия, до 10 последовательных запросов, без исторических данных, provider calls, fault/stress и destructive операций. Проверены только отклонения backtesting и AI evaluation при аргументе production; они остановились до чтения fixture. Реальные production запросы не выполнялись.

Первоначальный baseline остаётся в [`audit/baseline.md`](audit/baseline.md) как историческая запись. Применяйте этот файл вместе с [повторным отчётом](reports/stage-00-02-revalidation.md) для текущего статуса.
