# Data Layer

Исторические данные помощника живут отдельно от демостенда Django. Этот каталог описывает уже собранный слой и его перенос на Linux. Повторная конвертация CSV и повторный импорт не нужны.

Backend этот модуль не импортирует и исторические выборки сам не читает. Подключение к Django здесь не делается.

## Архитектура

| Данные | Где лежат | Как читаются |
| --- | --- | --- |
| Заказы, смены, ставки, уведомления, спрос и расстояния зон | PostgreSQL 17, база `drivee`, схема `drivee_data` | SQL через существующий сервис `postgres` |
| Лента `feed_snapshots`, 21 сутки | Parquet ZSTD в `data/processed/feed_snapshots/` | `data/feed_snapshots_reader.py`, PyArrow, один поток |
| Индекс групп строк | `data/experiments/out/read_speed/rowgroups.sqlite` | SQLite только на чтение, в память не загружается |
| Канал Django Channels | Redis 7.4, сервис `redis` | Короткоживущие сообщения. Истории там нет |

Шесть таблиц: `orders`, `shifts`, `bids`, `smart_notifications`, `zone_demand`, `zone_distances`. Первичные ключи, четыре внешних ключа и четыре вторичных индекса уже в дампе. Экспериментальные индексы из `data/sql/90_experimental_indexes.sql` не созданы.

Метки времени имеют тип `timestamp without time zone`. Часовой пояс не хранится и при чтении не подставляется. Значение `other` — обычный текст зоны, не пустое значение и не NULL. Пустые поля CSV записаны как NULL. Ноль остаётся нулём. Для `other` в `zone_distances` нет строки. `driver_id` не ссылается на отдельную таблицу водителей. Ограничения `sent_ts >= shift_start` нет: в источнике есть строки, где уведомление раньше начала смены.

## Что хранится в Git

В репозиторий входят исходники, а не массивы данных:

- `data/feed_snapshots_reader.py`
- `data/requirements.txt`
- `data/README.md`
- `data/sql/` — описание схемы и проверки. Дамп их уже содержит, заново копировать CSV не нужно.

`.gitignore` исключает CSV, `data/processed/`, Parquet, SQLite, `data/backups/`, `*.dump`, `data/experiments/` и виртуальные окружения.

Скрипты одноразовой конвертации остаются в `data/experiments/`. Для сервера они не нужны: Parquet и индекс уже собраны, а скрипты зависят от исходного CSV и Polars. Переносить каталог экспериментов целиком нельзя: в нём лежат промежуточные файлы.

## Что передаётся отдельно от GitHub

Каталог на сервере должен повторять эти относительные пути. Контрольные суммы SHA-256 лежат в `data/backups/SHA256SUMS` и тоже передаются вместе с данными, не через Git.

- `data/backups/drivee_data.dump` — логический дамп только схемы `drivee_data`, формат custom, сжатие gzip уровня 1.
- `data/processed/feed_snapshots/manifest.json`
- `data/processed/feed_snapshots/2025-12-01.parquet` … `2025-12-21.parquet`
- `data/experiments/out/read_speed/rowgroups.sqlite` — один файл индекса, не весь каталог `data/experiments/`.

Исходные CSV на сервер не копируются. Повторно упаковывать Parquet не нужно.

Проверка из корня репозитория:

```bash
sha256sum -c data/backups/SHA256SUMS
```

Дополнительно `manifest.json` хранит BLAKE2s каждого Parquet. Читатель при открытии сверяет BLAKE2s всего manifest с полем `manifest_blake2s` в SQLite и отказывается работать, если они разошлись.

В индексе записаны имена вида `2025-12-01.parquet`, без абсолютного пути Windows или Linux. Читатель открывает `data_dir / "{день}.parquet"`. Каталоги по умолчанию считаются от расположения `feed_snapshots_reader.py`, поэтому дерево `data/` должно лежать рядом с корнем проекта. Другое размещение задаётся аргументами `data_dir` и `index_path`.

## Зависимости чтения

Python 3.11 или новее и `pyarrow==26.0.1`. На машине сборки проверены Python 3.14.5 и PyArrow 26.0.1. `sqlite3` входит в стандартную библиотеку. Polars и NumPy рабочему читателю не нужны.

```bash
python -m pip install -r data/requirements.txt
```

Установка относится к окружению чтения данных, не к `backend/requirements`.

## PostgreSQL

Сервис Compose называется `postgres`, образ `postgres:17-alpine`, база и пользователь `drivee`. Том `postgres_data` смонтирован в `/var/lib/postgresql/data`. В production-файле сервис подключён к внутренней сети `data` и наружу порт не публикует. Этот порядок сохраняется: порты PostgreSQL и Redis не открывать.

Локальный запуск, если Compose не может прочитать `.env`:

```bash
COMPOSE_DISABLE_ENV_FILE=1 docker compose up -d --no-deps postgres
```

На сервере используются уже принятые production-файлы окружения и оба файла Compose. Обход `COMPOSE_DISABLE_ENV_FILE` туда переносить не нужно.

Перед восстановлением проверить, что схемы ещё нет. Если запрос вернул строки, остановиться. Не выполнять `--clean`, `DROP` и `TRUNCATE`.

```bash
docker compose exec -T postgres psql -U drivee -d drivee -c \
  "SELECT n.nspname, c.relname FROM pg_class AS c JOIN pg_namespace AS n ON n.oid = c.relnamespace WHERE n.nspname = 'drivee_data';"
```

Пустой результат позволяет восстановить дамп одним процессом. `--exit-on-error` и `--single-transaction` останавливают загрузку и откатывают её при первой ошибке. Команда не заменяет данные молча.

```bash
docker compose exec -T postgres pg_restore --exit-on-error --single-transaction \
  -U drivee -d drivee < data/backups/drivee_data.dump
```

`pg_restore --list` показывает состав архива и не является проверкой восстановления. Полная проверка — это загрузка в пустую схему и контрольные запросы. Поверх уже заполненной локальной базы дамп не восстанавливался.

После восстановления выполнить `data/sql/06_validate.sql`. Скрипт только читает и завершается ошибкой, если число строк или связь родитель-потомок не совпали. Ожидаемые количества: `orders` 1 532 344, `shifts` 35 705, `bids` 459 226, `smart_notifications` 1 187 661, `zone_demand` 58 020, `zone_distances` 3 249. Вместе 3 276 205.

Для сессии аналитика достаточно `work_mem=1MB`, `jit=off` и `max_parallel_workers_per_gather=0`. Это не глобальные настройки. `shared_buffers` и параметры надёжности не менять.

Повторный запуск контейнера данные не импортирует заново: они остаются в томе `postgres_data`.

## Parquet и проверка читателя

Файлы остаются в `data/processed/feed_snapshots/`. Индекс — в пути по умолчанию, указанном выше. Открытие читателя уже проверяет manifest и режим SQLite.

```python
from datetime import datetime
from feed_snapshots_reader import FeedSnapshots

with FeedSnapshots() as feed:
    assert feed.days == [f"2025-12-{day:02d}" for day in range(1, 22)]
```

На Linux тот же код работает без замены разделителей: пути собирает `pathlib`.

## Redis

Сервис называется `redis`, образ `redis:7.4-alpine`. Локальный файл Compose не задаёт AOF и именованный том. Production-файл запускает `redis-server --appendonly yes`, хранит данные в томе `redis_data` и помещает сервис во внутреннюю сеть `data`. Порт 6379 наружу не публикуется. Историю, CSV, Parquet и массивы заказов в Redis не загружать.

```bash
docker compose up -d --no-deps redis
docker compose exec -T redis redis-cli ping
docker compose exec -T redis redis-cli DBSIZE
```

Ответ `PONG` и `DBSIZE` 0 означают, что процесс жив и исторических ключей нет. Постоянство на сервере даёт том `redis_data` вместе с AOF из production-файла. Следующие запуски не требуют повторной загрузки PostgreSQL или Parquet.

## Локальный `.env`

Локальный `.env` не является корректным файлом Compose: строки записаны не в виде `KEY=VALUE`, и Compose останавливается с сообщением, что ключ содержит пробел. Файл не исправлялся. Для локального `docker compose` использовался `COMPOSE_DISABLE_ENV_FILE=1`, тогда действуют значения по умолчанию из `compose.yaml`. Исправление формата остаётся за DevOps. На production этот локальный файл не копировать: сервер уже берёт пароль базы и секреты из своих файлов окружения.

## Интерфейс читателя

Модуль `data/feed_snapshots_reader.py`. Результаты приходят потоком батчей PyArrow. Их не собирают в один список и не превращают в массив NumPy. После каждого законченного запроса читатель вызывает `release_unused()`. Одновременно открыт один Parquet-файл. Потоки Arrow ограничены одним.

```python
FeedSnapshots(
    data_dir: Path | None = None,
    index_path: Path | None = None,
    *,
    file_cache: int = 1,
    candidate_limit: int = 1344,
    release_unused: bool = True,
)
```

`file_cache` не меньше 1. `candidate_limit` — порог, после которого поиск по водителю или смене переходит от точечных групп к последовательному просмотру ключа. Значение 1344 измерено и менять его без нового замера не нужно.

Методы:

- `driver(driver_id: int, days: list[str] | None = None, columns: tuple[str, ...] | None = None)` — батчи одного водителя. `days` ограничивает сутки, например `["2025-12-01"]`.
- `shift(shift_id: int, columns: tuple[str, ...] | None = None)` — батчи одной смены.
- `between(start: datetime, end: datetime, columns: tuple[str, ...] | None = None)` — батчи полуинтервала `[start, end)`. Конец в полночь не захватывает следующие сутки.
- `last_snapshot(driver_id: int, start: datetime, end: datetime)` — один последний снимок в интервале или `None`.
- `close()` и менеджер контекста закрывают файлы и SQLite.

Колонки по умолчанию: `shift_id`, `driver_id`, `ts`, `driver_zone`, `radius_m`, `order_ids`, `pickup_m`. Для узкой выборки передайте нужный набор в `columns`. `ts` — `timestamp[ms]` без часового пояса. `driver_zone` может быть `other`. Пустые списки заказов остаются пустыми списками.

```python
from datetime import datetime
from feed_snapshots_reader import FeedSnapshots

start = datetime(2025, 12, 1)
end = datetime(2025, 12, 2)

with FeedSnapshots() as feed:
    snapshot = feed.last_snapshot(709, start, end)
    driver_rows = sum(
        batch.num_rows
        for batch in feed.driver(709, days=["2025-12-01"], columns=("driver_id", "ts", "driver_zone"))
    )
    shift_rows = sum(batch.num_rows for batch in feed.shift(27393, columns=("shift_id", "ts")))
    window_rows = sum(
        batch.num_rows
        for batch in feed.between(datetime(2025, 12, 1, 8, 0), datetime(2025, 12, 1, 8, 15))
    )
```

Память процесса на выборочном чтении одного водителя оставалась около 50 МиБ. Не увеличивайте `file_cache` и не отключайте `release_unused`, пока нет отдельного замера.

Будущему контейнеру backend понадобятся сам модуль, каталог `data/processed/feed_snapshots/` и файл индекса по относительному пути. Сейчас образ backend эти файлы не содержит, и Compose их не монтирует. Пока это размещение не добавлено отдельно, Django историческую ленту не видит.

## Примеры SQL

Схема в каждом имени указана явно. В `search_path` backend её добавлять не нужно.

```sql
SELECT order_id, created_ts, from_zone, to_zone, status
FROM drivee_data.orders
WHERE order_id = 740416;

SELECT order_id, created_ts, status, passenger_price
FROM drivee_data.orders
WHERE created_ts >= TIMESTAMP '2025-12-01 08:00:00'
  AND created_ts < TIMESTAMP '2025-12-01 08:15:00';

SELECT shift_id, shift_start, shift_end, rides, earnings
FROM drivee_data.shifts
WHERE driver_id = 250
  AND shift_start >= TIMESTAMP '2025-12-01 00:00:00'
  AND shift_start < TIMESTAMP '2025-12-02 00:00:00'
ORDER BY shift_start;

SELECT coalesce(sum(earnings), 0) AS earnings
FROM drivee_data.shifts
WHERE driver_id = 250;

SELECT order_id, bid_ts, bid_price, outcome
FROM drivee_data.bids
WHERE driver_id = 709
  AND shift_id = 27393
ORDER BY bid_ts;

SELECT order_id, shift_id, sent_ts, status, wave
FROM drivee_data.smart_notifications
WHERE driver_id = 709
  AND sent_ts >= TIMESTAMP '2025-12-01 00:00:00'
  AND sent_ts < TIMESTAMP '2025-12-02 00:00:00'
ORDER BY sent_ts;

SELECT slot_start, orders, rides, drivers_in_feed
FROM drivee_data.zone_demand
WHERE zone = '1'
  AND slot_start >= TIMESTAMP '2025-12-01 08:00:00'
  AND slot_start < TIMESTAMP '2025-12-01 09:00:00'
ORDER BY slot_start;

SELECT distance_km
FROM drivee_data.zone_distances
WHERE zone_a = 1
  AND zone_b = 2;
```

`final_price`, `recommended_price`, `cancel_ts`, расстояние подачи и часть цен спроса могут быть NULL. Фильтр по зоне учитывает текст `other` отдельно от числовых кодов. Сравнение меток времени идёт без преобразования часового пояса.

## Подключение к backend

Django читает таблицы через уже существующее соединение и модуль `backend/voice/history.py`. Лента читается тем же `feed_snapshots_reader.py`, без второй копии алгоритма. В контейнере каталог задаёт `DRIVEE_DATA_DIR=/srv/drivee-data`. Туда смонтированы только `processed/feed_snapshots` и `experiments/out/read_speed`, только на чтение. Дамп в контейнер не монтируется и в образ не копируется.

Локально источник — `./data` от корня репозитория. На сервере в `production.env` нужно задать:

```bash
DRIVEE_HOST_DATA=/home/deploy/drivee-copilot/data
```

Без этой переменной Compose ищет `./data` внутри каталога релиза, где больших файлов нет. Запуск от этого не зависит: история отвечает, что лента не подключена. `deploy.sh` по-прежнему не вызывает `pg_restore` и не читает CSV.

Вопрос о заработке, сменах, ставках, уведомлениях, сводке, историческом спросе, расстоянии зон или последнем снимке обрабатывается только если в запросе передан `driver_id`. Демонстрационные заказы «Анна» и «Иван» остаются для сессии без этого поля. Ответ помечает декабрь 2025 как историю, а не как текущую ленту. Поле ответа `access` равно `demo`: отдельной проверки, что водитель запрашивает только свою историю, в проекте пока нет. Перед production `driver_id` нужно связывать с авторизованной сессией. Новую систему входа этот модуль не добавляет.

Идентификатор водителя принимается в диапазоне 1…32767. Время запроса пересекается с окном 2025-12-01 … 2025-12-22. Выборка ограничена 10 строками. SQL остаётся параметризованным. Если схемы `drivee_data` или файлов ленты нет, метод возвращает явную недоступность и не подставляет числа.

Ленту читает один поток. Одновременно допускается одно чтение и три ожидающих запроса. Остальные сразу получают ответ, что лента занята. Ожидание чтения ограничено 3 секундами. Отмена ожидания не прерывает уже начатое чтение: оно завершается и освобождает место в очереди. При остановке Uvicorn ASGI lifespan закрывает SQLite и Parquet в том же потоке и завершает этот поток.
