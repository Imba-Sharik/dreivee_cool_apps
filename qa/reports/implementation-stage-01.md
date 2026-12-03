# Этап 1/10 — единая кодовая база и локальный стенд

Дата 2026-12-03, Asia/Yakutsk. **QA-стенд на master проверен. Синхронизация рабочей ветки и допуск к этапу 2 BLOCKED до действия пользователя.**

## Git и выбранная основа

| Ref | SHA |
|---|---|
| Локальный datascients / HEAD | 9bd4b6b02d64137d3b0f3cceda182a58cf397dc6 |
| origin/master и GitHub master | 5621d77eba9d77040fc75b933ac2464c6122de69 |
| origin/datascients и GitHub datascients | e4a77f17f73a88d59fc0be0c996e3623471ef712 |

После git fetch origin рабочее дерево содержит только прежний untracked qa/. HEAD...master = 0/1, HEAD...origin/datascients = 22/0. Master...origin/datascients = 23/0, merge-base — e4a77f1. Опубликованный datascients является предком master. Различия деревьев отражают изменения, сделанные позже на master. Объединение истории и перенос всей ветки не требуются. Рекомендуемая основа — master 5621d77. Для работоспособности стенда использован сохранённый снимок этого SHA в qa, проверен хеш исполняемых файлов. Продуктовый код на рабочем HEAD не редактировался.

Для перехода на проверенную основу, из корня текущего репозитория:

~~~powershell
git status --short
git fetch origin
git rev-parse origin/master
git ls-tree -r --name-only origin/master -- qa
git switch -c codex/driveassist-baseline origin/master
git status --short
git rev-parse HEAD
~~~

Проверить, что SHA по-прежнему 5621d77eba9d77040fc75b933ac2464c6122de69, под qa/ в master нет отслеживаемых путей и в рабочем дереве ожидается только qa/. При изменившемся SHA сначала пересверить разницу. Команда создаёт новую ветку и сохраняет локальный datascients. Самостоятельно она не выполнялась.

## Совместимость компонентов

| Компонент | Master 5621d77 | Datascients e4a77f1 и решение |
|---|---|---|
| Replay | Архивный каталог, подготовленные фрагменты, загрузка финальных CSV | Локальный срез через DRIVEE_REPLAY_DIR, финальный upload отсутствует. Сохранить master |
| Scoring | Отдельный оригинальный order_scoring и экономический ранжировщик | Подбор есть, отдельное текущее ядро отсутствует. Сохранить master |
| Preferences | Профиль между сменами, city_only, migration 0005 | Условия в состоянии смены. Сохранить master |
| Auto offers | Подтверждение условий и pending offer, известные FAIL | Автоотклик есть, иной lifecycle. Согласовать тесты master с Product |
| География | Именованные настройки, направление и numeric destination_zone | Именованная география есть, прежнего numeric контракта нет. Сохранить master |
| Ride lifecycle | Replay показывает ожидание и затем назначение | На предыдущем прогоне manual accept сразу давал pickup. Контракт master сохраняется |
| History | История и ответы в контексте replay, итог смены | История есть, отдельный актуальный shift_summary отсутствует. Сохранить master |
| Data reader | Оригинальный потоковый Parquet, поиск архивной смены | Reader есть, без более позднего поиска master. Сохранить master |
| SQLite Index | Индекс row groups, RO runtime | Присутствует. Формат совместим с проверенной выборкой master |
| RAG | Hybrid RAG и актуализация фильтров/контекста | Hybrid RAG сохранён в обеих ветках. Дополнительный перенос не требуется |
| Redis | Django Redis и ограниченный RAG-кэш | Присутствуют, сохранить реализацию master |
| Demand | Спрос, события и сценарии предложения маршрута | Базовая аналитика есть. Сохранить master |
| Shift planning | Планирование смены, отдельные Python/SQL модули | Более раннее поведение без текущих модулей. Сохранить master |
| Voice | STT, LLM, TTS, Fast Path и подготовленные клипы | Присутствуют, маршруты и UI расходятся. Сохранить master |
| Wake phrase | Wake token и компоненты wake-word | Текущие компоненты отсутствуют. Сохранить master. Запуск wake-сервиса не входил в smoke |
| Early STT | Действующий early path с настройкой отключения | Opt-in через early_stt=1. Решение о поведении по умолчанию отложено |
| Logging | Журнал, экспорт и сохранение при сбросе демо | Журнал есть, поведение при сбросе отличается. Сохранить master |
| Frontend | Финальная форма и актуальные экраны | Replay только с локальным срезом. Route test проходит. Кандидат для отдельного переноса совместимости Node, после проверки формата маршрутов |
| API | Upload, рекомендация, Replay, wake token, OpenAPI | Более узкий набор путей. Сохранить master |
| Tests | Актуальные Replay и RAG тесты, известные сбои Harness и зоны | Наборы отличаются. Полное замещение тестов не требуется |

Предлагаемый точечный перенос на следующем согласованном этапе — проверить приём Node 22 для JSON в replay-routes на master, сохранив актуальные данные маршрутов и тестовые ожидания. Изменения Early STT переносить только после проверки контракта и лимита обращений. Локальные материалы и подготовленные QA-отчёты сверены с главной Notion, SRS, C4, технической документацией, API, симулятором, метриками, реестром, приёмкой, RTM и Plan / Fact. Исторический продуктовый прогон из Notion не считался измерением текущего стенда. [Проект в Notion](https://app.notion.com/p/4266cda1001f81cfa73eeb45076ed7bf)

## Docker, зависимости и внесённые изменения

Рабочие backend, frontend, PostgreSQL и Redis healthy в момент read-only инвентаризации, Caddy в Created. Frontend опубликован на 127.0.0.1:3000. Docker daemon по-прежнему возвращает No such image для точного ID c527d1c6… рабочего backend. QA использует другие имеющиеся теги, хранит PostgreSQL и Redis на tmpfs, backend только во внутренней сети, frontend на 127.0.0.1:30103. Рабочие volumes не подключены на запись. Исторические bind mounts — RO. Проверены хеши backend earnings.py, frontend replay-demo.tsx и reader. Последний совпадает в HEAD и master.

Минимальное техническое изменение — qa/acceptance/master-5621d77.override.yaml. Backend получил проверку health. Frontend ждёт здоровый backend и проверяет штатный proxy. Это устраняет гонку между стартом контейнера и доступностью API, наблюдавшуюся при прежнем smoke. DRIVEE_RAG_ENABLED явно выключен для прогона без провайдеров. Остальные изменения — отчёт, инструкции QA, реестр и доказательства запуска. Сборка образов, npm ci и повторная установка зависимостей не требовались. Проверка чистой установки зависимостей не выполнялась.

Среда: Python 3.12.16, Node 22.23.5, Next.js 16.4.6, PostgreSQL 17.12, Redis 7.4.12, PyArrow 26.0.1, Chromium 158.0.8127.88 через Playwright MCP. Backend Dockerfile использует python:3.12-slim и requirements.txt. Frontend Dockerfile использует node:22-bookworm-slim и npm ci по lock-файлу. Linux Chromium для штатного контейнерного voice-suite отсутствовал в предыдущем прогоне. Доступный MCP Chromium использован для браузерного smoke.

## Data Layer и Hybrid RAG

- Dump присутствует, 67 142 020 байт. 21 Parquet, 619 103 696 байт (~590,42 МиБ), manifest complete, SQLite 18 194 432 байт (~17,35 МиБ). В metadata Parquet за 1 декабря 743 819 строк и 91 группа. Первая группа 8192 строк, ZSTD. Уровень сжатия этим чтением не проверен.
- Reader вернул 114 строк 70736 за 10 минут. Проверено 20 кандидатов, фактически прочитан один row group одного файла. SQLite открыт в режиме read-only. Индекс содержит files, row_groups, driver_group, shift_group и meta. SQL-скрипты загрузки, схемы, индексов и планирования присутствуют; dump не восстанавливался.
- В рабочем PostgreSQL обнаружены таблицы drivee_data. SELECT EXISTS в read-only транзакции подтвердил записи shifts и orders. Каталожная статистика n_live_tup была нулевой, точное число строк не измерялось. Изолированная QA-БД получила только миграции приложения. Глубокий архивный поиск и история через SQL в QA не проверены. Для них при необходимости потребуется разрешённое ограниченное read-only подключение или отдельный малый срез. Рабочие данные не импортировались.
- В обоих деревьях есть RagDocument, RagEmbedding, DriverShiftContext, миграция 0003, index_rag, sync_rag_events и refresh_rag_sources. Master импортировал сервис после django.setup(), default 512. Кодирование f16le, text-embedding-3-small, ограниченный retrieval, cache-aside с TTL 120 с, инвалидацией, бюджетом 4 МиБ, fallback и ключами контекста водителя и смены проверены по реализации и существующему набору тестов. Реальный индекс и внешние источники не синхронизировались. RAG штатно отключён в smoke. Внешних AI-вызовов 0.

## Миграции, smoke и регрессия

Чистая QA-БД приняла все пять voice migrations. django check, makemigrations --check --dry-run и migrate --check прошли. PostgreSQL pg_isready успешен, Redis PONG. Ручной тест показал UI 200, proxy health 200, OpenAPI 200, каталог 200 с тремя подготовленными сменами. Playwright импортировал три синтетических CSV, 201, лента 401–403, голосовая кнопка и ручной отклик доступны. В отдельном HTTP probe рекомендация зоны 29 вернула заказ 401. Штатный голосовой диалог не запускался. Совместимость миграций с рабочей БД не проверялась путём применения.

Backend 138 PASS из 141, 3 прежних FAIL. Suite включает RAG и FinalFragment. Django 19,287 с, Docker wall 24,225 с. Frontend 14 PASS и один loader blocker replay-routes (ERR_IMPORT_ATTRIBUTE_MISSING). Reader и API probe прошли. Отдельные исторические наборы и Golden 200 не перезапускались. Сбой автоотклика и два Harness FAIL внесены ранее в реестр.

## Ресурсы и готовность

Контрольный запуск с ожиданием готовности занял 22,809 с wall. Backend и frontend отметились healthy, proxy health вернул 200. После замера остановлены четыре QA-сервиса. Одновременный срез четырёх контейнеров: backend 116,6 МиБ / 0,15%, frontend 448,1 МиБ / 0,00%, PostgreSQL 102,9 МиБ / 1,24%, Redis 3,50 МиБ / 0,56%. Сумма 671,10 МиБ и 1,95% CPU в том же срезе. Backend test peak 110 368 КиБ. Reader 217,02 мс на ограниченное чтение, 155 236 КиБ peak RSS процесса после импорта Django/PyArrow. Это комбинированный процесс. Браузерный RSS отдельно не измерялся. Загрузки образов, копирования архивов и роста постоянных volumes не было. Запись дополнительных логов и точный прирост Docker writable layers отдельно не измерялись.

Стенд локально воспроизводим. Единая рабочая ветка требует выполнения указанных команд пользователем. Этап 2 не начат. Остаются три backend FAIL, JSON-loader на master, изолированный SQL-архив и блокеры голосового бюджета и штатного экспорта из предыдущей приёмки. Рабочие сервисы и production не затронуты. Commit, push, merge и rebase не выполнялись.

[Доказательства запуска](../regression/results/implementation-stage-01/) · [QA Compose](../acceptance/compose.yaml) · [Master override](../acceptance/master-5621d77.override.yaml) · [Предыдущая приёмка](final-acceptance-revalidation.md)

