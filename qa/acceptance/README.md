# Изолированный Stage 10.3

Из корня проекта в авторизованной локальной оболочке. Контекст предварительно сверяется с рабочим Docker Desktop. Конфигурация использует имеющиеся образы без pull/build и выделенный проект drivee-qa-103. PostgreSQL/Redis на tmpfs, backend только во внутренней сети, доступ браузера только через localhost:30103. Frontend копирует небольшой исходный проект в файловую систему своего контейнера. Перегенерация OpenAPI и сборочные записи происходят там. Volume зависимостей монтируется read-only по исходному пути.

```powershell
$f = 'qa/acceptance/compose.yaml'
docker --context desktop-linux compose -f $f config -q
docker --context desktop-linux compose -f $f up -d --no-build --pull never
Invoke-WebRequest http://localhost:30103/api/health/
docker --context desktop-linux compose -f $f exec -T backend python -B /qa-api-probe.py
docker --context desktop-linux compose -f $f stop
```

В браузере используйте localhost. Next dev блокировал HMR при 127.0.0.1. Рабочий Compose, БД и volume uploads не используются. По завершении временные сервисы останавливаются, контейнеры не удаляются. tmpfs теряет состояние тестовой сессии, сохраняйте доказательства заранее. [Отчёт](../reports/stage-10-03-local-acceptance.md)

## Проверенный master для этапа 1/10

Используйте существующий снимок master 5621d77 и ожидайте готовности backend и frontend. Внешние провайдеры выключены в QA.

~~~powershell
$f = 'qa/acceptance/compose.yaml'
$o = 'qa/acceptance/master-5621d77.override.yaml'
docker compose -f $f -f $o config -q
docker compose -f $f -f $o up -d --wait --wait-timeout 60 --no-build --pull never backend frontend-aligned
curl.exe -fsS http://localhost:30103/api/health/
docker compose -f $f -f $o stop frontend-aligned backend postgres redis
~~~
