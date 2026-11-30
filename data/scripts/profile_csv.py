"""One-pass, bounded-memory profile of the seven Drivee CSV files.

Stdlib only. Does not load a file into memory, write temp files, or start databases.
"""

from __future__ import annotations

import csv
import hashlib
import struct
import sys
import time
from array import array
from decimal import Decimal, InvalidOperation
from pathlib import Path

csv.field_size_limit(8 * 1024 * 1024)

ROOT = Path(__file__).resolve().parents[1]
FILES = (
    "zone_distances.csv",
    "shifts.csv",
    "zone_demand.csv",
    "bids.csv",
    "smart_notifications.csv",
    "orders.csv",
    "feed_snapshots.csv",
)

EXACT_CAP = 4096
DRIVER_CAP = 65536
DAY_CAP = 4000
SHORT_VALUE = 64
HLL_P = 14
MONTH_DAYS = (0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31)
INT16_MAX = 32767
INT32_MAX = 2147483647
INT64_MAX = 9223372036854775807
UINT8_MAX = 255
UINT16_MAX = 65535
UINT32_MAX = 4294967295
UINT64_MAX = 18446744073709551615


def stable_hash(text: str) -> int:
    digest = hashlib.blake2s(text.encode("utf-8"), digest_size=8).digest()
    return int.from_bytes(digest, "little")


class HyperLogLog:
    """Fixed 16 KiB register file. Estimate is approximate."""

    def __init__(self) -> None:
        self.m = 1 << HLL_P
        self.regs = array("B", bytes(self.m))

    def add(self, text: str) -> None:
        value = stable_hash(text)
        index = value & (self.m - 1)
        word = value >> HLL_P
        width = 64 - HLL_P
        rank = width + 1 if word == 0 else width - word.bit_length() + 1
        if rank > self.regs[index]:
            self.regs[index] = rank

    def estimate(self) -> float:
        inverse = 0.0
        zeros = 0
        for register in self.regs:
            inverse += 2.0 ** (-register)
            if register == 0:
                zeros += 1
        alpha = 0.7213 / (1.0 + 1.079 / self.m)
        estimate = alpha * self.m * self.m / inverse
        if estimate <= 2.5 * self.m and zeros:
            estimate = self.m * __import__("math").log(self.m / zeros)
        return estimate


class Cardinality:
    def __init__(self, cap: int) -> None:
        self.cap = cap
        self.counts: dict[str, int] | None = {}
        self.hll: HyperLogLog | None = None
        self.approximate = False

    def add(self, value: str) -> None:
        if len(value) > SHORT_VALUE or self.counts is None:
            self._spill(value if len(value) <= SHORT_VALUE else None)
            if len(value) > SHORT_VALUE and self.hll is not None:
                self.hll.add(value)
            elif self.counts is None and self.hll is not None and len(value) <= SHORT_VALUE:
                self.hll.add(value)
            return
        current = self.counts.get(value)
        if current is not None:
            self.counts[value] = current + 1
            return
        if len(self.counts) >= self.cap:
            self._spill(value)
            return
        self.counts[value] = 1

    def _spill(self, extra: str | None) -> None:
        if self.counts is None:
            return
        hll = HyperLogLog() if self.hll is None else self.hll
        for key in self.counts:
            hll.add(key)
        if extra is not None:
            hll.add(extra)
        self.counts = None
        self.hll = hll
        self.approximate = True

    def value(self) -> tuple[int, bool]:
        if self.counts is not None:
            return len(self.counts), False
        if self.hll is None:
            return 0, False
        return int(round(self.hll.estimate())), True


def parse_int(text: str) -> tuple[int, bool] | None:
    if not text:
        return None
    negative = text[0] == "-"
    digits = text[1:] if negative else text
    if not digits or not digits.isdigit() or len(digits) > 20:
        return None
    leading_zero = len(digits) > 1 and digits[0] == "0"
    return int(text), leading_zero


def parse_decimal(text: str) -> Decimal | None:
    if not text or not any(mark in text for mark in ".eE"):
        return None
    try:
        value = Decimal(text)
    except InvalidOperation:
        return None
    if not value.is_finite():
        return None
    return value


def loses_float32(text: str) -> bool:
    try:
        packed = struct.pack("f", float(text))
    except (OverflowError, ValueError):
        return True
    back = struct.unpack("f", packed)[0]
    try:
        return Decimal(str(back)) != Decimal(text)
    except InvalidOperation:
        return True


def valid_timestamp(text: str) -> bool:
    if len(text) == 10:
        return _valid_date(text)
    if len(text) > 19 and text[19] == "." and text[20:].isdigit():
        return valid_timestamp(text[:19])
    if len(text) != 19 or text[4] != "-" or text[7] != "-" or text[10] != " " or text[13] != ":" or text[16] != ":":
        return False
    if not (
        text[:4].isdigit()
        and text[5:7].isdigit()
        and text[8:10].isdigit()
        and text[11:13].isdigit()
        and text[14:16].isdigit()
        and text[17:19].isdigit()
    ):
        return False
    hour = int(text[11:13])
    minute = int(text[14:16])
    second = int(text[17:19])
    if hour > 23 or minute > 59 or second > 59:
        return False
    return _valid_date(text[:10])


def _valid_date(text: str) -> bool:
    if len(text) != 10 or text[4] != "-" or text[7] != "-" or not (text[:4].isdigit() and text[5:7].isdigit() and text[8:10].isdigit()):
        return False
    year = int(text[:4])
    month = int(text[5:7])
    day = int(text[8:10])
    if not 1 <= month <= 12:
        return False
    limit = MONTH_DAYS[month]
    if month == 2 and (year % 4 == 0 and (year % 100 != 0 or year % 400 == 0)):
        limit = 29
    return 1 <= day <= limit


def timestamp_key(text: str) -> tuple:
    if len(text) == 10:
        return (text + " 00:00:00", 0, 1)
    if len(text) == 19:
        return (text, 0, 1)
    return (text[:19], int(text[20:]), 10 ** (len(text) - 20))


def timestamp_less(left: str, right: str) -> bool:
    left_key = timestamp_key(left)
    right_key = timestamp_key(right)
    if left_key[0] != right_key[0]:
        return left_key[0] < right_key[0]
    return left_key[1] * right_key[2] < right_key[1] * left_key[2]


def field_bytes(text: str) -> int:
    return len(text) if text.isascii() else len(text.encode("utf-8"))


class Column:
    def __init__(self, name: str, cap: int) -> None:
        self.name = name
        self.bytes = 0
        self.nulls = 0
        self.ints = 0
        self.floats = 0
        self.timestamps = 0
        self.others = 0
        self.leading_zeros = 0
        self.negatives = 0
        self.int_min: int | None = None
        self.int_max: int | None = None
        self.dec_min: Decimal | None = None
        self.dec_max: Decimal | None = None
        self.float32_lossy = 0
        self.ts_min: str | None = None
        self.ts_max: str | None = None
        self.ts_inversions = 0
        self.ts_ties = 0
        self.prev_ts: str | None = None
        self.max_len = 0
        self.examples: list[str] = []
        self.card = Cardinality(cap)

    def observe(self, value: str) -> None:
        self.bytes += field_bytes(value)
        if len(value) > self.max_len:
            self.max_len = len(value)
        if value == "":
            self.nulls += 1
            return
        self.card.add(value)
        if len(value) >= 10 and value[4:5] == "-" and valid_timestamp(value):
            self.timestamps += 1
            if self.ts_min is None or timestamp_less(value, self.ts_min):
                self.ts_min = value
            if self.ts_max is None or timestamp_less(self.ts_max, value):
                self.ts_max = value
            if self.prev_ts is not None:
                if timestamp_less(value, self.prev_ts):
                    self.ts_inversions += 1
                elif value == self.prev_ts:
                    self.ts_ties += 1
            self.prev_ts = value
            return
        parsed = parse_int(value)
        if parsed is not None:
            number, leading = parsed
            self.ints += 1
            if leading:
                self.leading_zeros += 1
            if number < 0:
                self.negatives += 1
            self.int_min = number if self.int_min is None else min(self.int_min, number)
            self.int_max = number if self.int_max is None else max(self.int_max, number)
            return
        decimal_value = parse_decimal(value)
        if decimal_value is not None:
            self.floats += 1
            if decimal_value < 0:
                self.negatives += 1
            self.dec_min = decimal_value if self.dec_min is None else min(self.dec_min, decimal_value)
            self.dec_max = decimal_value if self.dec_max is None else max(self.dec_max, decimal_value)
            if loses_float32(value):
                self.float32_lossy += 1
            return
        self.others += 1
        if len(self.examples) < 5 and value[:40] not in self.examples:
            self.examples.append(value[:40])


class ListStats:
    def __init__(self) -> None:
        self.empty = 0
        self.min_len: int | None = None
        self.max_len = 0
        self.total_len = 0
        self.elements = 0
        self.numeric = 0
        self.non_numeric = 0
        self.negatives = 0
        self.overflow = 0
        self.min_value: int | None = None
        self.max_value: int | None = None
        self.examples: list[str] = []

    def observe(self, text: str) -> int:
        if text == "":
            length = 0
        else:
            length = 0
            start = 0
            while True:
                found = text.find(";", start)
                token = text[start:] if found < 0 else text[start:found]
                length += 1
                self._token(token)
                if found < 0:
                    break
                start = found + 1
        self.total_len += length
        self.min_len = length if self.min_len is None else min(self.min_len, length)
        if length > self.max_len:
            self.max_len = length
        if length == 0:
            self.empty += 1
        return length

    def _token(self, token: str) -> None:
        parsed = parse_int(token)
        if parsed is None:
            self.non_numeric += 1
            if len(token) > 20 and token.lstrip("-").isdigit():
                self.overflow += 1
            if len(self.examples) < 5 and token[:40] not in self.examples:
                self.examples.append(token[:40])
            return
        number, _leading = parsed
        self.numeric += 1
        self.elements += 1
        if number < 0:
            self.negatives += 1
        self.min_value = number if self.min_value is None else min(self.min_value, number)
        self.max_value = number if self.max_value is None else max(self.max_value, number)


def iter_rows(path: Path):
    raw_bytes = 0
    with path.open("rb") as handle:
        def lines():
            nonlocal raw_bytes
            for line in handle:
                raw_bytes += len(line)
                yield line.decode("utf-8")

        for row in csv.reader(lines()):
            yield row
    iter_rows.last_bytes = raw_bytes


iter_rows.last_bytes = 0


def memory_counters() -> tuple[int, int, int, int] | None:
    if sys.platform != "win32":
        return None
    import ctypes
    from ctypes import wintypes

    class Counters(ctypes.Structure):
        _fields_ = (
            ("cb", wintypes.DWORD),
            ("PageFaultCount", wintypes.DWORD),
            ("PeakWorkingSetSize", ctypes.c_size_t),
            ("WorkingSetSize", ctypes.c_size_t),
            ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
            ("QuotaPagedPoolUsage", ctypes.c_size_t),
            ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
            ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
            ("PagefileUsage", ctypes.c_size_t),
            ("PeakPagefileUsage", ctypes.c_size_t),
        )

    counters = Counters()
    counters.cb = ctypes.sizeof(counters)
    get_process_memory_info = ctypes.windll.psapi.GetProcessMemoryInfo
    get_process_memory_info.argtypes = [wintypes.HANDLE, ctypes.POINTER(Counters), wintypes.DWORD]
    get_process_memory_info.restype = wintypes.BOOL
    ok = get_process_memory_info(
        ctypes.windll.kernel32.GetCurrentProcess(),
        ctypes.byref(counters),
        counters.cb,
    )
    if not ok:
        return None
    return (
        int(counters.WorkingSetSize),
        int(counters.PeakWorkingSetSize),
        int(counters.PagefileUsage),
        int(counters.PeakPagefileUsage),
    )


def system_times() -> tuple[int, int, int] | None:
    if sys.platform != "win32":
        return None
    import ctypes
    from ctypes import wintypes

    class FileTime(ctypes.Structure):
        _fields_ = (("low", wintypes.DWORD), ("high", wintypes.DWORD))

    idle, kernel, user = FileTime(), FileTime(), FileTime()
    ok = ctypes.windll.kernel32.GetSystemTimes(ctypes.byref(idle), ctypes.byref(kernel), ctypes.byref(user))
    if not ok:
        return None

    def as_int(value: FileTime) -> int:
        return (value.high << 32) + value.low

    return as_int(idle), as_int(kernel), as_int(user)


def uint_name(low: int, high: int) -> str | None:
    if low < 0:
        return None
    if high <= UINT8_MAX:
        return "UInt8"
    if high <= UINT16_MAX:
        return "UInt16"
    if high <= UINT32_MAX:
        return "UInt32"
    if high <= UINT64_MAX:
        return "UInt64"
    return None


def int_name(low: int, high: int) -> str | None:
    if -128 <= low and high <= 127:
        return "Int8"
    if -32768 <= low and high <= INT16_MAX:
        return "Int16"
    if -2147483648 <= low and high <= INT32_MAX:
        return "Int32"
    if -INT64_MAX - 1 <= low and high <= INT64_MAX:
        return "Int64"
    return None


def postgres_int(low: int, high: int) -> str:
    if -32768 <= low and high <= INT16_MAX:
        return "SMALLINT"
    if -2147483648 <= low and high <= INT32_MAX:
        return "INTEGER"
    if -INT64_MAX - 1 <= low and high <= INT64_MAX:
        return "BIGINT"
    return "NUMERIC"


def mean(total: int, count: int) -> str:
    if count == 0:
        return "n/a"
    return f"{total / count:.4f}"


def profile_generic(path: Path, columns: list[Column], rows) -> dict:
    width = len(columns)
    data_rows = 0
    bad_width = 0
    for row in rows:
        data_rows += 1
        if len(row) != width:
            bad_width += 1
        limit = min(len(row), width)
        for index in range(limit):
            columns[index].observe(row[index])
        if data_rows % 1000000 == 0:
            print(f"progress file={path.name} rows={data_rows}", file=sys.stderr, flush=True)
    return {"rows": data_rows, "bad_width": bad_width}


def profile_feed(path: Path, columns: list[Column], rows) -> dict:
    names = [column.name for column in columns]
    expected = ["shift_id", "driver_id", "ts", "driver_zone", "radius_m", "order_ids", "pickup_m"]
    if names != expected:
        raise SystemExit(f"unexpected feed header: {names}")
    orders = ListStats()
    pickups = ListStats()
    zone_counts: dict[str, int] = {}
    radius_counts: dict[str, int] = {}
    zone_overflow = False
    radius_overflow = False
    day_counts: dict[str, int] | None = {}
    day_overflow = False
    driver_counts: dict[int, int] | None = {}
    driver_last: dict[int, str] | None = {}
    driver_dropped = False
    same_second = 0
    driver_inversions = 0
    global_inversions = 0
    global_ties = 0
    prev_ts: str | None = None
    mismatches = 0
    first_mismatch = 0
    first_inversion = 0
    bad_width = 0
    data_rows = 0
    non_ascii = 0
    for row in rows:
        data_rows += 1
        if len(row) != 7:
            bad_width += 1
            continue
        shift_id, driver_id, ts, zone, radius, order_text, pickup_text = row
        columns[0].observe(shift_id)
        columns[1].observe(driver_id)
        columns[2].observe(ts)
        columns[3].observe(zone)
        columns[4].observe(radius)
        columns[5].observe(order_text)
        columns[6].observe(pickup_text)
        if not (
            shift_id.isascii()
            and driver_id.isascii()
            and ts.isascii()
            and zone.isascii()
            and radius.isascii()
            and order_text.isascii()
            and pickup_text.isascii()
        ):
            non_ascii += 1
        order_len = orders.observe(order_text)
        pickup_len = pickups.observe(pickup_text)
        if order_len != pickup_len:
            mismatches += 1
            if first_mismatch == 0:
                first_mismatch = data_rows
        if not zone_overflow:
            zone_counts[zone] = zone_counts.get(zone, 0) + 1
            if len(zone_counts) > 256:
                zone_overflow = True
                zone_counts.clear()
        if not radius_overflow:
            radius_counts[radius] = radius_counts.get(radius, 0) + 1
            if len(radius_counts) > 256:
                radius_overflow = True
                radius_counts.clear()
        parsed_driver = parse_int(driver_id)
        if valid_timestamp(ts):
            day = ts[:10]
            if day_counts is not None:
                day_counts[day] = day_counts.get(day, 0) + 1
                if len(day_counts) > DAY_CAP:
                    day_overflow = True
                    day_counts = None
            if prev_ts is not None:
                if timestamp_less(ts, prev_ts):
                    global_inversions += 1
                    if first_inversion == 0:
                        first_inversion = data_rows
                elif ts == prev_ts:
                    global_ties += 1
            prev_ts = ts
            if parsed_driver is not None and driver_counts is not None and driver_last is not None and not parsed_driver[1]:
                driver_key = parsed_driver[0]
                driver_counts[driver_key] = driver_counts.get(driver_key, 0) + 1
                previous = driver_last.get(driver_key)
                if previous is not None:
                    if timestamp_less(ts, previous):
                        driver_inversions += 1
                    elif ts == previous:
                        same_second += 1
                driver_last[driver_key] = ts
                if len(driver_counts) > DRIVER_CAP:
                    driver_dropped = True
                    driver_counts = None
                    driver_last = None
        if data_rows % 1000000 == 0:
            usage = memory_counters()
            rss = usage[0] if usage else -1
            print(f"progress file={path.name} rows={data_rows} rss={rss}", file=sys.stderr, flush=True)
    return {
        "rows": data_rows,
        "bad_width": bad_width,
        "orders": orders,
        "pickups": pickups,
        "zone_counts": zone_counts,
        "radius_counts": radius_counts,
        "zone_overflow": zone_overflow,
        "radius_overflow": radius_overflow,
        "day_counts": day_counts,
        "day_overflow": day_overflow,
        "driver_counts": driver_counts,
        "driver_dropped": driver_dropped,
        "same_second": same_second,
        "driver_inversions": driver_inversions,
        "global_inversions": global_inversions,
        "global_ties": global_ties,
        "first_inversion": first_inversion,
        "mismatches": mismatches,
        "first_mismatch": first_mismatch,
        "non_ascii": non_ascii,
    }


def numeric_bounds(column: Column) -> tuple[int | Decimal, int | Decimal] | None:
    lows = []
    highs = []
    if column.int_min is not None and column.int_max is not None:
        lows.append(column.int_min)
        highs.append(column.int_max)
    if column.dec_min is not None and column.dec_max is not None:
        lows.append(column.dec_min)
        highs.append(column.dec_max)
    if not lows:
        return None
    return min(lows), max(highs)


def recommend(column: Column, list_stats: ListStats | None = None) -> str:
    present = column.ints + column.floats + column.timestamps + column.others
    nullable = "NULL" if column.nulls else "NOT NULL"
    card, approx = column.card.value()
    card_text = f"{'~' if approx else ''}{card}"
    if list_stats is not None:
        return recommend_list(column.name, list_stats, nullable, card_text)
    if column.others or (column.timestamps and (column.ints or column.floats)) or (column.floats and column.ints and column.leading_zeros):
        return f"TEXT ({nullable}); кардинальность {card_text}; смешанные или нечисловые значения, компактный числовой тип без потерь не выбран"
    if column.timestamps and not column.ints and not column.floats and not column.others:
        return f"Timestamp ({nullable}); PostgreSQL TIMESTAMP WITHOUT TIME ZONE; кардинальность {card_text}"
    if column.floats and not column.ints and not column.timestamps and not column.others:
        kind = "Float64" if column.float32_lossy else "Float32"
        pg = "DOUBLE PRECISION" if column.float32_lossy else "REAL"
        exact = "Float32 теряет значение" if column.float32_lossy else "Float32 сохраняет все встреченные значения"
        return (
            f"{kind} ({nullable}); PostgreSQL {pg} или NUMERIC для десятичной записи; {exact}; "
            f"диапазон {column.dec_min}..{column.dec_max}; кардинальность {card_text}"
        )
    if column.ints and column.floats and not column.timestamps and not column.others:
        return (
            f"NUMERIC/Float64 ({nullable}); есть и целые, и дробные; Float32 "
            f"{'не подходит' if column.float32_lossy else 'подходит для встреченных значений'}; "
            f"кардинальность {card_text}"
        )
    if column.ints and not column.floats and not column.timestamps and not column.others:
        if column.leading_zeros:
            return f"TEXT ({nullable}); есть ведущие нули ({column.leading_zeros}), целочисленный тип их не сохранит"
        low = column.int_min if column.int_min is not None else 0
        high = column.int_max if column.int_max is not None else 0
        unsigned = uint_name(low, high)
        signed = int_name(low, high)
        chosen = unsigned or signed or "NUMERIC"
        return (
            f"{chosen} ({nullable}); диапазон {low}..{high}; "
            f"возможны UInt={unsigned or 'нет'}, Int={signed or 'нет'}; "
            f"PostgreSQL {postgres_int(low, high)}; Float32 для этого столбца не использовать; "
            f"кардинальность {card_text}"
        )
    if present == 0:
        return f"все значения пустые ({nullable})"
    return f"TEXT ({nullable}); кардинальность {card_text}"


def recommend_list(name: str, stats: ListStats, nullable: str, card_text: str) -> str:
    if stats.non_numeric or stats.min_value is None or stats.max_value is None:
        return (
            f"TEXT ({nullable}); в массиве нечисловые элементы {stats.non_numeric}; "
            f"сырая кардинальность ячейки {card_text}"
        )
    low = stats.min_value
    high = stats.max_value
    unsigned = uint_name(low, high)
    signed = int_name(low, high)
    chosen = unsigned or signed or "NUMERIC"
    pg_item = postgres_int(low, high)
    return (
        f"List({chosen}) ({nullable}); элемент {low}..{high}; "
        f"PostgreSQL {pg_item}[]; сырая кардинальность ячейки {card_text}"
    )


def driver_summary(counts: dict[int, int] | None, dropped: bool) -> str:
    if dropped or counts is None:
        return "точное число строк по водителям не сохранено: уникальных driver_id больше 65536"
    if not counts:
        return "нет целочисленных driver_id"
    values = sorted(counts.values())
    last = len(values) - 1

    def pick(fraction: float) -> int:
        return values[min(last, int(fraction * last))]

    return (
        f"водителей {len(counts)}; строк на водителя min {values[0]}, "
        f"p50 {pick(0.50)}, p95 {pick(0.95)}, max {values[-1]}"
    )


def emit_column(column: Column, rows: int, file_size: int, list_stats: ListStats | None = None) -> None:
    card, approx = column.card.value()
    share = 100.0 * column.bytes / file_size if file_size else 0.0
    bounds = numeric_bounds(column)
    print(f"  column {column.name}")
    print(f"    bytes {column.bytes} share_pct {share:.4f}")
    print(f"    nulls {column.nulls} ints {column.ints} floats {column.floats} timestamps {column.timestamps} others {column.others}")
    print(f"    negatives {column.negatives} leading_zeros {column.leading_zeros} float32_lossy {column.float32_lossy}")
    print(f"    max_len {column.max_len}")
    if column.int_min is not None:
        print(f"    int_range {column.int_min} {column.int_max}")
    if column.dec_min is not None:
        print(f"    decimal_range {column.dec_min} {column.dec_max}")
    if column.ts_min is not None:
        print(f"    ts_range {column.ts_min} {column.ts_max} inversions {column.ts_inversions} ties {column.ts_ties}")
    if bounds is not None:
        print(f"    numeric_bounds {bounds[0]} {bounds[1]}")
    print(f"    cardinality {'~' if approx else ''}{card} of_non_null_values rows {rows}")
    if column.examples:
        print(f"    other_examples {column.examples}")
    print(f"    recommendation {recommend(column, list_stats)}")


def emit_file(path: Path, columns: list[Column], result: dict, elapsed: float, file_size: int) -> None:
    rows = result["rows"]
    raw_bytes = iter_rows.last_bytes
    print(f"FILE {path.name}")
    print(f"  size_bytes {file_size}")
    print(f"  bytes_read {raw_bytes}")
    print(f"  rows {rows}")
    print(f"  columns {','.join(column.name for column in columns)}")
    print(f"  bad_width {result['bad_width']}")
    print(f"  seconds {elapsed:.3f}")
    print(f"  mb_per_s {(file_size / 1048576) / elapsed if elapsed else 0:.3f}")
    print(f"  rows_per_s {rows / elapsed if elapsed else 0:.1f}")
    field_total = sum(column.bytes for column in columns)
    print(f"  field_bytes {field_total} overhead_bytes {file_size - field_total}")
    for column in columns:
        list_stats = None
        if column.name == "order_ids":
            list_stats = result.get("orders")
        elif column.name == "pickup_m" and "pickups" in result:
            list_stats = result.get("pickups")
        emit_column(column, rows, file_size, list_stats)
    if "orders" in result:
        emit_feed(result, rows, file_size, columns)
    print("ENDFILE")


def emit_feed(result: dict, rows: int, file_size: int, columns: list[Column]) -> None:
    orders: ListStats = result["orders"]
    pickups: ListStats = result["pickups"]
    print("  FEED")
    print(
        f"    order_ids len_min {orders.min_len} len_mean {mean(orders.total_len, rows)} "
        f"len_max {orders.max_len} empty {orders.empty} elements {orders.elements} "
        f"numeric {orders.numeric} non_numeric {orders.non_numeric} negatives {orders.negatives} "
        f"overflow {orders.overflow} value_min {orders.min_value} value_max {orders.max_value}"
    )
    print(
        f"    pickup_m len_min {pickups.min_len} len_mean {mean(pickups.total_len, rows)} "
        f"len_max {pickups.max_len} empty {pickups.empty} elements {pickups.elements} "
        f"numeric {pickups.numeric} non_numeric {pickups.non_numeric} negatives {pickups.negatives} "
        f"overflow {pickups.overflow} value_min {pickups.min_value} value_max {pickups.max_value}"
    )
    if orders.examples:
        print(f"    order_non_numeric_examples {orders.examples}")
    if pickups.examples:
        print(f"    pickup_non_numeric_examples {pickups.examples}")
    print(f"    length_mismatches {result['mismatches']} first_data_row {result['first_mismatch']}")
    print(
        f"    global_ts_inversions {result['global_inversions']} first_data_row {result['first_inversion']} "
        f"consecutive_equal_ts {result['global_ties']}"
    )
    print(
        f"    per_driver_ts_inversions {result['driver_inversions']} "
        f"extra_events_same_driver_same_second {result['same_second']}"
    )
    print(f"    same_second_note not_counted_as_duplicates")
    print(f"    drivers {driver_summary(result['driver_counts'], result['driver_dropped'])}")
    print(f"    non_ascii_rows {result['non_ascii']} bad_width {result['bad_width']}")
    if result["zone_overflow"]:
        print("    driver_zone counts dropped: more than 256 distinct raw values")
    else:
        items = sorted(result["zone_counts"].items(), key=lambda item: item[0])
        print(f"    driver_zone distinct {len(items)} values {items}")
    if result["radius_overflow"]:
        print("    radius_m counts dropped: more than 256 distinct raw values")
    else:
        items = sorted(result["radius_counts"].items(), key=lambda item: (-item[1], item[0]))
        print(f"    radius_m distinct {len(items)} values {items}")
    if result["day_overflow"] or result["day_counts"] is None:
        print("    days dropped: more than 4000 distinct dates")
    else:
        items = sorted(result["day_counts"].items())
        print(f"    days {len(items)}")
        for day, count in items:
            print(f"    day {day} {count}")
    fixed = packed_width(columns)
    array_bytes = 0
    if orders.max_value is not None and orders.min_value is not None:
        array_bytes += orders.elements * width_of(orders.min_value, orders.max_value)
    if pickups.max_value is not None and pickups.min_value is not None:
        array_bytes += pickups.elements * width_of(pickups.min_value, pickups.max_value)
    packed = rows * fixed + array_bytes
    print(
        f"    packed_estimate_bytes {packed} fixed_row_bytes {fixed} array_payload_bytes {array_bytes} "
        f"source_bytes {file_size} ratio {packed / file_size if file_size else 0:.4f}"
    )
    print("    packed_assumption dense little-endian values, no null bitmap, page header, TOAST, index, or PostgreSQL alignment")


def width_of(low: int, high: int) -> int:
    name = uint_name(low, high) or int_name(low, high) or "NUMERIC"
    return {"UInt8": 1, "Int8": 1, "UInt16": 2, "Int16": 2, "UInt32": 4, "Int32": 4, "UInt64": 8, "Int64": 8}.get(name, 16)


def packed_width(columns: list[Column]) -> int:
    total = 0
    for column in columns:
        if column.name in {"order_ids", "pickup_m"}:
            continue
        if column.timestamps and not column.ints and not column.floats and not column.others:
            total += 8
            continue
        if column.ints and not column.floats and not column.timestamps and not column.others and not column.leading_zeros:
            low = column.int_min or 0
            high = column.int_max or 0
            total += width_of(low, high)
            continue
        total += 8
    return total


def column_cap(name: str) -> int:
    if name == "driver_id":
        return DRIVER_CAP
    return EXACT_CAP


def main() -> None:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    started = time.perf_counter()
    cpu_started = time.process_time()
    sys_started = system_times()
    mem_started = memory_counters()
    print(f"memory_start {mem_started}")
    print("temp_files_bytes 0")
    print("threads 1")
    for name in FILES:
        path = ROOT / name
        file_size = path.stat().st_size
        header = None
        rows = iter_rows(path)
        header = next(rows)
        header[0] = header[0].lstrip("\ufeff")
        columns = [Column(column_name, column_cap(column_name)) for column_name in header]
        for column, value in zip(columns, header):
            column.bytes += field_bytes(value)
        clock = time.perf_counter()
        cpu = time.process_time()
        if name == "feed_snapshots.csv":
            result = profile_feed(path, columns, rows)
        else:
            result = profile_generic(path, columns, rows)
        elapsed = time.perf_counter() - clock
        cpu_elapsed = time.process_time() - cpu
        usage = memory_counters()
        print(f"  cpu_seconds {cpu_elapsed:.3f} cpu_one_core_pct {100.0 * cpu_elapsed / elapsed if elapsed else 0:.1f}")
        print(f"  memory_after_file {usage}")
        emit_file(path, columns, result, elapsed, file_size)
    elapsed = time.perf_counter() - started
    cpu_elapsed = time.process_time() - cpu_started
    sys_ended = system_times()
    mem_ended = memory_counters()
    print(f"TOTAL seconds {elapsed:.3f}")
    print(f"TOTAL cpu_seconds {cpu_elapsed:.3f} cpu_one_core_pct {100.0 * cpu_elapsed / elapsed if elapsed else 0:.1f}")
    if sys_started and sys_ended:
        idle = sys_ended[0] - sys_started[0]
        kernel = sys_ended[1] - sys_started[1]
        user = sys_ended[2] - sys_started[2]
        busy = (kernel - idle) + user
        total = kernel + user
        pct = 100.0 * busy / total if total else 0.0
        print(f"TOTAL system_cpu_pct {pct:.1f} note includes other processes during the run")
    else:
        print("TOTAL system_cpu_pct unavailable")
    print(f"TOTAL memory_end {mem_ended}")
    if mem_started and mem_ended:
        print(f"TOTAL rss_delta {mem_ended[0] - mem_started[0]}")
        print(f"TOTAL peak_working_set {mem_ended[1]}")
        print(f"TOTAL commit_delta {mem_ended[3] - mem_started[2]}")
    print("TOTAL temp_files_bytes 0")


if __name__ == "__main__":
    main()
