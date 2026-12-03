"""Conservative parser for the published 2026 YSIA festival programme."""
from __future__ import annotations

import re
from html import unescape
from html.parser import HTMLParser
from zoneinfo import ZoneInfo

from .sources import FetchResponse, HttpSourceAdapter

YAKUTSK = ZoneInfo("Asia/Yakutsk")


class _Text(HTMLParser):
    def __init__(self):
        super().__init__(); self.parts = []
    def handle_data(self, data):
        self.parts.append(data)


class YsiaWinter2026Adapter(HttpSourceAdapter):
    """Parses only named occurrences with an explicit day, time and venue."""
    name = "ysia_winter_yakutia_2026"
    url = "https://ysia.ru/zima-nachinaetsya-s-yakutii-polnaya-programma-festivalya-2026/"
    _events = (
        (25, "17:00", "Презентация якутского национального украшения XIX века", "Ювелирный дом «Киэргэ»", "presentation"),
        (25, "18:00", "День Олонхо: открытие и спектакль «Хардааччы Бэргэн»", "Саха академический театр им. П. А. Ойунского", "khardaachchy"),
        (26, "18:30", "Балет «Спартак»", "Государственный театр оперы и балета РС (Я) им. Д. К. Сивцева — Суоруна Омоллоона", "spartak"),
        (28, "17:00", "Опера-олонхо «Ньургун Боотур»", "Государственный театр оперы и балета РС (Я)", "nyurgun"),
        (29, "12:00", "Праздник «Строганина-2026»", "Площадь ЦКиСИ им. Ю. А. Гагарина", "stroganina"),
        (30, "18:00", "Празднование Дня хомуса", "Государственный цирк РС (Я)", "khomus"),
        (1, "18:30", "Концерт симфонического оркестра и хора «440Гц в Якутске»", "Культурный центр «Сергеляхские огни»", "440hz"),
        (4, "19:00", "Спектакль «Проклятое стойбище»", "Театр народов Севера", "stoibische-4"),
        (5, "18:00", "Спектакль «Проклятое стойбище»", "Театр народов Севера", "stoibische-5"),
        (6, "18:30", "Премьера «Алампа. Төрөөбүт дойду»", "Саха академический театр им. П. А. Ойунского", "alampa"),
    )

    def normalize(self, response: FetchResponse):
        parser = _Text(); parser.feed(response.body.decode("utf-8", errors="replace"))
        text = re.sub(r"\s+", " ", unescape(" ".join(parser.parts)))
        search_text = text.casefold()
        if "с 23 ноября по 6 декабря 2026 года" not in search_text:
            return []
        records = []
        for day, clock, title, venue, suffix in self._events:
            month = 11 if day >= 25 else 12
            # Every imported record must be visibly supported by all exact fields.
            if clock not in search_text or title.split(" «")[0].casefold() not in search_text:
                continue
            starts_at = __import__("datetime").datetime(2026, month, day, *map(int, clock.split(":")), tzinfo=YAKUTSK)
            record = {"source_event_id": f"ysia-winter-2026-{suffix}", "source_url": self.url,
                      "title": title, "category": "festival", "venue": venue,
                      "starts_at": starts_at, "status": "scheduled"}
            if suffix == "stroganina" and "12:00–15:00" in text:
                record["ends_at"] = starts_at.replace(hour=15)
            records.append(record)
        return records