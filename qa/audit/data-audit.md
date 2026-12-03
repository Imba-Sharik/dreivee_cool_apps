# Аудит исторических данных

## Расположение и объём

Проверены метаданные файлов, CSV заголовки, `data/README.md`, `docs/drivee-data-layer.md` и remote Notion «Симулятор смены и данные». Ни один большой файл не сканировался целиком; рабочая база и файлы не менялись.

| Файл в локальном `data/` | Размер байт | Поля по заголовку |
|---|---:|---|
| `feed_snapshots.csv` | 3,367,100,778 | `shift_id, driver_id, ts, driver_zone, radius_m, order_ids, pickup_m` |
| `orders.csv` | 100,769,658 | `order_id, created_ts, from_zone, to_zone, trip_distance_m, trip_duration_s, passenger_price, recommended_price, status, final_price, cancel_ts` |
| `smart_notifications.csv` | 84,150,824 | `shift_id, driver_id, order_id, sent_ts, reaction_ts, status, driver_zone, price, pickup_m, wave` |
| `bids.csv` | 35,520,588 | `order_id, driver_id, shift_id, bid_ts, source, bid_price, pickup_m, pickup_s, outcome, accept_ts, done_ts` |
| `zone_demand.csv` | 2,324,483 | `zone, slot_start, orders, rides, cancelled_no_driver, avg_passenger_price, drivers_in_feed, drivers_with_bids` |
| `shifts.csv` | 2,033,243 | `shift_id, driver_id, shift_start, shift_end, rides, earnings` |
| `zone_distances.csv` | 36,452 | `zone_a, zone_b, distance_km` |

CSV суммарно ~3.59 GB (≈3.34 GiB). Это исторический внутренний набор с закрытыми исходами; файлы в `.gitignore`, не tracked. Локальная документация описывает историческую ленту из Parquet ZSTD за 21 день, `data/processed/feed_snapshots/2025-12-01.parquet` … `2025-12-21.parquet`, и read-only SQLite row-group index `data/experiments/out/read_speed/rowgroups.sqlite`. Интеграция использует PyArrow reader батчами, ограничивает кэш одним файлом и не загружает весь набор в RAM.

Data README указывает PostgreSQL 17 (`drivee_data` schema) для orders, shifts, bids, smart notifications, demand, distances; SQL-скрипты создания/валидации находятся в `data/sql/`. Фактическое состояние запущенной базы не проверялось, запросы к PostgreSQL не выполнялись. README описывает декабрь 2025 как диапазон данных и 21 день Parquet; полный диапазон базовых CSV по столбцам/строкам потоковым сканированием в этом этапе не проверялся.

## Связи и формат

- `feed_snapshots.order_ids` и `pickup_m` — позиционные списки, разделитель `;`; связь по позиции критична.
- Снимок ленты соединяется с `orders` по `order_id`; исторические ставки и уведомления связываются по shift/driver/order идентификаторам и временным меткам.
- `zone_demand` и `zone_distances` являются справочно-агрегатными таблицами; расстояние может обозначать иной маршрутный смысл, чем прямая дистанция подачи.
- Времена исторического кейса местные без timezone. Backtest должен использовать строго префикс событий, доступных на момент решения.
- В финальном пакете из Notion отсутствуют bids/outcomes и финальные/закрытые поля: `smart_notifications` без `reaction_ts/status`, `orders` без `status/final_price/cancel_ts`. Не использовать их для выбора в replay.

## Качество, backtesting и leakage

Связанные исторические сущности и Parquet/SQLite слой позволяют выбирать префикс смены и сравнивать политики без полной загрузки ленты в память. В Notion EXP-01 описан эксперимент на трёх фрагментах (541 снимок, 9,185 позиций; 392 разошедшихся решения — 72.5%). Это проверка разницы двух правил отбора на синтетических фрагментах, а не независимая метка выгодности, не полный backtest реализации и не доказательство экономического результата.

Разделение наборов возможно по смене и/или времени, но надо исключить пересечение order/shift и повторяющиеся снимки между train/calibration/evaluation. Главный leakage-риск — чтение будущих feed snapshots, `outcome`, `final_price`, `status`, `cancel_ts`, последующих принятых/завершённых поездок либо целой строки архивного итога до момента `t`. Реальный payout/доход не равен эвристическому gross ₽/hour. Probability-of-acceptance модель требует отдельной проверки selection bias: исходы видны только по уже сделанным ставкам.

## Готовность данных

| Направление | Статус | Условие следующего этапа |
|---|---|---|
| Backtesting доступности и replay | Подготовка возможна | Изолированный test sample, replay clock, исключение будущих столбцов, логировать запросившийся префикс. |
| Независимая разметка выгодности | Частично | Разработать заранее утверждённые слепые критерии; скрытая судейская метка недоступна, собственную метку обозначить внутренней. |
| Временной диапазон/типы/пропуски | Частично | CSV заголовки и локальная схема проверены; полные counts, типы Parquet, missingness не пересчитывались из-за размера. Использовать существующие manifests/валидации, затем выборочную потоковую проверку. |
| PostgreSQL / SQLite | Источники и reader описаны | Подключать только read-only или отдельную тестовую базу; никакого обновления рабочего архива. |
| Новая финальная смена | Master поддерживает 3 CSV upload | Проверить синтетические файлы и лимиты на локальном изолированном стенде; исключить утечку закрытых полей. |

