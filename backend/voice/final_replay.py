"""Import a single competition fragment without loading the historical archive."""
import csv
from datetime import timedelta
from io import TextIOWrapper

from rest_framework.exceptions import ValidationError

from .replay import NOTIFICATION_LIFETIME, instant, replay_order


MAX_UPLOAD_BYTES = 10 * 1024 * 1024


def number(value, minimum=0):
    parsed = int(value)
    if not minimum <= parsed <= 2147483647:
        raise ValueError("число вне допустимого диапазона")
    return parsed


def timestamp(value):
    parsed = instant(value)
    if parsed.tzinfo is not None:
        raise ValueError("ожидается местное время без часового пояса")
    return parsed


def zone(value):
    return value if value == "other" else number(value, 1)


def read_rows(upload, columns, parse):
    stream = TextIOWrapper(upload.file, encoding="utf-8-sig", newline="")
    reader = csv.DictReader(stream)
    try:
        if not set(columns).issubset(reader.fieldnames or ()):
            raise ValueError("не хватает обязательных столбцов: " + ", ".join(columns))
        for row in reader:
            yield parse(row)
    except (ValueError, TypeError, AttributeError, csv.Error) as exc:
        raise ValidationError(f"{upload.name}, строка {max(1, reader.line_num)}: {exc}") from exc
    finally:
        stream.detach()


def parse_frame(row):
    ids = row["order_ids"].split(";") if row["order_ids"] else []
    distances = row["pickup_m"].split(";") if row["pickup_m"] else []
    entries = [(str(number(key, 1)), number(distance)) for key, distance in zip(ids, distances, strict=True)]
    if len({key for key, _ in entries}) != len(entries):
        raise ValueError("заказ повторяется внутри снимка ленты")
    return timestamp(row["ts"]), entries


def parse_notice(row):
    return (timestamp(row["sent_ts"]), str(number(row["order_id"], 1)),
            number(row["pickup_m"]), number(row["price"], 1))


def import_fragment(files):
    names = ("feed_snapshots", "smart_notifications", "orders")
    for name in names:
        if name not in files or len(files.getlist(name)) != 1:
            raise ValidationError(f"Выберите один файл {name}.csv.")
    if sum(files[name].size for name in names) > MAX_UPLOAD_BYTES:
        raise ValidationError("Загрузите фрагмент одной смены. Общий лимит трёх файлов — 10 МБ.")

    frames = sorted(read_rows(files["feed_snapshots"], ("ts", "order_ids", "pickup_m"), parse_frame),
                    key=lambda frame: frame[0])
    notices = sorted(read_rows(files["smart_notifications"], ("sent_ts", "order_id", "pickup_m", "price"), parse_notice))
    if not frames:
        raise ValidationError("В feed_snapshots.csv нужен хотя бы один снимок ленты.")
    start = min(frames[0][0], notices[0][0]) if notices else frames[0][0]
    end = max(frames[-1][0], notices[-1][0]) if notices else frames[-1][0]
    if end - start > timedelta(minutes=20):
        raise ValidationError("Загрузите фрагмент продолжительностью до 20 минут.")
    end += timedelta(seconds=NOTIFICATION_LIFETIME)
    ids = {key for _, entries in frames for key, _ in entries}
    ids.update(key for _, key, _, _ in notices)

    def seconds(value):
        return (value - start).total_seconds()

    def parse_order(row):
        key = str(number(row["order_id"], 1))
        if key not in ids:
            return None
        cooked = {**row, "order_id": key, "from_zone": zone(row["from_zone"]),
                  "to_zone": zone(row["to_zone"]), "passenger_price": number(row["passenger_price"], 1),
                  "recommended_price": number(row["recommended_price"]) if row["recommended_price"] else None,
                  "trip_duration_s": number(row["trip_duration_s"], 1)}
        return key, (seconds(timestamp(row["created_ts"])), replay_order(cooked))

    orders = {}
    columns = ("order_id", "created_ts", "from_zone", "to_zone", "passenger_price", "recommended_price", "trip_duration_s")
    for entry in read_rows(files["orders"], columns, parse_order):
        if entry is not None:
            key, order = entry
            if key in orders:
                raise ValidationError(f"В orders.csv повторяется заказ №{key}.")
            orders[key] = order
    missing = ids - orders.keys()
    if missing:
        raise ValidationError(f"В orders.csv отсутствуют заказы из ленты или уведомлений: {', '.join(sorted(missing)[:5])}.")

    metadata = {"shift_id": -1, "start": start.isoformat(" "), "end": end.isoformat(" ")}
    return (metadata, orders, [(seconds(stamp), entries) for stamp, entries in frames],
            [(seconds(stamp), key, distance, price) for stamp, key, distance, price in notices])
