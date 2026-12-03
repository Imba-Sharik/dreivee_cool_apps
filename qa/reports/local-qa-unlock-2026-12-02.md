# Разблокировка локального QA-окружения

**Дата:** 2 декабря 2026 г. (Asia/Yakutsk)  
**Git target:** `f685f85de6590d63fa95720a8f6fd52aa9e89f9f`  
**Итог:** Docker Engine доступен за пределами Codex sandbox; текущие backend tests прошли, существующие frontend asset tests прошли, frontend browser suite заблокирован отсутствующим Chromium. Live AI evaluation не запускалась: текущий frontend не связан с backend API, живой backend image не соответствует checkout и содержит ключи провайдеров.

## Docker и доступ к локальным контейнерам

Вызов `docker info` внутри sandbox на `desktop-linux` вернул `open //./pipe/dockerDesktopLinuxEngine: Access is denied`. `docker --context default info` внутри sandbox вернул явное `docker client ... must be run with elevated privileges` и `Access is denied` для `//./pipe/docker_engine`. Повторный **read-only** вызов с повышенным разрешением подключился к Docker Desktop и показал доступный Linux Engine. Это подтверждает, что первоначальный отказ был ограничением sandbox/уровня доступа к named pipe, а не остановленным Docker daemon.

Наличие исходных объектов на момент проверки: 7 application containers — 4 запущены и healthy (frontend, backend, PostgreSQL, Redis), один Caddy container в состоянии `Created`, два прежних dev-контейнера остановлены; 5 образов (backend, frontend, PostgreSQL 17, Redis 7.4, Caddy 2). Persistent PostgreSQL volume подключён к основной БД; он не удалялся. Source data mounts в работающем backend — read-only. Дополнительные QA-run containers после тестов завершились и остались остановленными; их/volumes не удаляли.

Контейнеры приложения относятся к Compose project `drivee-copilot`. Работающий backend image `sha256:c527d1c6…` не является текущим checkout: в нём отсутствуют текущие `voice/order_scoring.py` и `voice/test_replay.py`; running backend и frontend не смонтированы из исходников репозитория. Текущая ветка локально — `datascients`, SHA `f685f85…`. Поэтому live server smoke не использовался как свидетельство по текущему коду.

У основного backend image установлены действующие OpenAI, Groq и Fish Audio credentials (зафиксировано только наличие, значения не читались/не раскрывались). Реальный AI provider не вызывался. Для backend тест-процесса эти переменные были явно пустыми; тесты, которым нужен model response, используют предусмотренные в существующем тест-наборе mocks.

## Выполненные существующие проверки

### Backend

`python -B -m django test voice --parallel 1 --noinput` выполнен в уже имеющемся `drivee-copilot-backend:latest` image, с read-only mount текущих `backend/voice`, `backend/config` и replay fixtures. Пакеты не устанавливались; использованы зависимости image. Django создал отдельную `test_drivee`, выполнил **133 теста — OK**, затем удалил только эту тестовую БД. Основная `drivee` и `drivee_rag_local` остались отдельными базами; после прогона `test_drivee` отсутствует. Один worker, `--parallel 1`.

Измерение test child process: Django test duration **13.657 s**; total wrapper elapsed **17.144 s**; CPU user **3.224 s**, system **0.845 s**; peak RSS **108,584 KiB ≈106 MiB**. Установленные данные и mounts были только read-only. Фактический output сохранён в [`backend-voice-suite-20261202.log`](backend-voice-suite-20261202.log).

Первый запуск остановился до тестов из-за отсутствовавшего в image `yakutsk-demo-routes.json`; тестовая БД была закрыта Django. Повторный запуск с read-only mount существующей папки `frontend/app/shift/data` прошёл все тесты. Ничего в backend/frontend репозитории не менялось.

### Frontend

- Существующий `test:clips` выполнен на Node `v22.23.5` из уже имеющегося `drivee-copilot-frontend` image и существующего read-only `node_modules` volume; пакеты не устанавливались. После добавления ожидаемого read-only backend asset mount — **8 passed, 0 failed**, test duration **715.8 ms**. Первый запуск имел 5 pass и один test file setup error из-за отсутствовавшего `/backend/voice/clip_phrases.json`; корректный повтор прошёл весь набор.
- Существующий `test:voice` найден в том же node_modules volume, однако все 26 тестов остановились в `before` hook до тестовых действий: отсутствует Playwright Chromium `chromium_headless_shell-1255`. Браузер не скачивался и не устанавливался. Это block, не 26 функциональных failures.
- Дополнительный локальный браузерный smoke через Playwright MCP загрузил `http://localhost:3000/`: HTTP страница открылась с title `Drive Assistant`, отображаются два демо-заказа; UI показал «Связь не подтверждена». В консоли: health check `GET /api/health/` → `308` → `GET /api/health` → `404`. Прямой read-only backend health внутри контейнера `/api/health/` дал `200 {"status":"ok"}`. Caddy сейчас только `Created`, поэтому local frontend port 3000 не маршрутизирует API к backend. Запросы к платным AI endpoints не отправлялись; браузер загрузил только обычные map tiles.

Снимок Docker ресурсов до теста: backend **130.3 MiB / 0.14% CPU**, frontend **99.09 MiB / 0%**, PostgreSQL **37.53 MiB / 0.01%**, Redis **7.293 MiB / 0.67%**. Stage 2 prepared runner: 69.817 ms, sampled peak RSS **41.719 MiB**. Ресурсы Chromium suite не измерялись, так как бинарник отсутствует и тестовая логика не стартовала.

## AI Evaluation и наблюдения

В текущем checkout выполнен подготовленный AI Evaluation runner: [`local-unlock-20261202-static-01`](../ai_evaluation/results/local-unlock-20261202-static-01/summary.json). Корпус контрактно валиден; 200/200 golden cases остаются `BLOCKED`, PASS/FAIL/NOT_RUN = 0/0/0, `real_ai_attempted=0`, provider calls = 0. Это корректно: backend unit/integration suite с Django test database подтверждает поведение приложения под существующими fixtures, но не является фактическим live AI ответом; такие тесты не записаны как `live` observations и не превратились в оценку модели.

Два фактических non-AI наблюдения для follow-up: (1) frontend/backend local health proxy path сейчас не работает при прямом обращении к frontend port 3000; (2) backend service отвечает healthy по внутреннему health route, но образ запущенного сервиса старее/неполон относительно checkout `f685f85`. Связывать эти runtime traces с Golden кейсами нельзя, поэтому runner не получил искусственно сконструированный observations JSONL.

## Оставшиеся блокеры

1. Поднять согласованный **local non-production** frontend/backend stack на текущем pinned SHA с исправным API reverse proxy; текущие backend image и browser frontend не доказывают совместимость с checkout.
2. Playwright package присутствует, но совместимый Chromium отсутствует. Browser/E2E suite требует заранее подготовленного локального Chromium runtime; в рамках запрета на установки его не скачивали.
3. В основном backend environment обнаружены настроенные AI-provider credentials. Нужен изолированный тестовый provider configuration; без отдельного разрешения фактические платные/внешние AI вызовы не выполнять.
4. Для AI runner нужны сырые фактические outputs с `case_id`, состоянием, доказательством и источником. Существующие backend tests не заменяют эти outputs.
5. Production не использовался; Stage 3 не запускался.

Текущая работа меняла только `qa/`. Commit и push не выполнялись; рабочие контейнеры, БД и volumes не изменялись. Обновлённый static runner не означает переход к Stage 3.
