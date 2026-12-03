"""Conservative adapter for Sakha Theatre public HTML/JSON-LD."""
from __future__ import annotations

import json
from datetime import datetime
from html.parser import HTMLParser
from urllib.parse import urljoin

from django.utils.dateparse import parse_datetime

from .sources import FetchResponse, HttpSourceAdapter


class _JsonLdParser(HTMLParser):
    def __init__(self):
        super().__init__(); self.blocks = []; self._json = False; self._parts = []
    def handle_starttag(self, tag, attrs):
        self._json = tag == "script" and dict(attrs).get("type") == "application/ld+json"
        if self._json: self._parts = []
    def handle_data(self, data):
        if self._json: self._parts.append(data)
    def handle_endtag(self, tag):
        if tag == "script" and self._json:
            self.blocks.append("".join(self._parts)); self._json = False


class SakhaTheatreAdapter(HttpSourceAdapter):
    name = "sakha_theatre"
    url = "https://sakhatheatre.ru/"

    def normalize(self, response: FetchResponse):
        parser = _JsonLdParser(); parser.feed(response.body.decode("utf-8", errors="replace"))
        events = []
        for block in parser.blocks:
            try: payload = json.loads(block)
            except json.JSONDecodeError: continue
            for item in payload if isinstance(payload, list) else [payload]:
                if not isinstance(item, dict) or item.get("@type") not in {"Event", "TheaterEvent"}: continue
                start = parse_datetime(item.get("startDate", ""))
                if start is None or start.tzinfo is None or not item.get("name"):
                    continue
                end = parse_datetime(item.get("endDate", ""))
                if end is not None and (end.tzinfo is None or end <= start): end = None
                location = item.get("location") if isinstance(item.get("location"), dict) else {}
                source_url = urljoin(self.url, item.get("url") or self.url)
                events.append({"source_event_id": item.get("@id") or source_url, "source_url": source_url,
                               "title": item["name"].strip(), "venue": str(location.get("name") or "Саха театр"),
                               "starts_at": start, "ends_at": end, "status": "cancelled" if item.get("eventStatus", "").endswith("EventCancelled") else "scheduled"})
        return events