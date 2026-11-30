"""Isolated async source adapter contracts; no scheduler or database writes."""
from __future__ import annotations

import asyncio
import hashlib
from dataclasses import dataclass
from datetime import datetime
from email.utils import parsedate_to_datetime
from typing import Mapping, Protocol, Sequence
from urllib.request import Request, urlopen
from urllib.error import HTTPError


@dataclass(frozen=True)
class FetchResponse:
    url: str
    status: int
    body: bytes
    etag: str | None
    last_modified: datetime | None
    content_hash: str


class SourceAdapter(Protocol):
    name: str
    url: str
    async def fetch(self, previous: FetchResponse | None = None) -> FetchResponse: ...
    def normalize(self, response: FetchResponse) -> Sequence[Mapping[str, object]]: ...


class HttpSourceAdapter:
    """HTTP conditional fetch only; subclasses own parsing and source permission."""
    name = "unconfigured"
    url = ""
    timeout_seconds = 10

    async def fetch(self, previous: FetchResponse | None = None) -> FetchResponse:
        headers = {"User-Agent": "DriveAssistantRAG/1.0 (+contact-required)"}
        if previous and previous.etag:
            headers["If-None-Match"] = previous.etag
        if previous and previous.last_modified:
            headers["If-Modified-Since"] = previous.last_modified.strftime("%a, %d %b %Y %H:%M:%S GMT")
        return await asyncio.to_thread(self._fetch_sync, headers)

    def _fetch_sync(self, headers: Mapping[str, str]) -> FetchResponse:
        request = Request(self.url, headers=dict(headers))
        try:
            with urlopen(request, timeout=self.timeout_seconds) as response:
                body = response.read()
                modified = response.headers.get("Last-Modified")
                return FetchResponse(self.url, response.status, body, response.headers.get("ETag"),
                                     parsedate_to_datetime(modified) if modified else None,
                                     hashlib.sha256(body).hexdigest())
        except HTTPError as exc:
            if exc.code != 304:
                raise
            return FetchResponse(self.url, 304, b"", exc.headers.get("ETag"), None, "")

    def normalize(self, response: FetchResponse) -> Sequence[Mapping[str, object]]:
        raise NotImplementedError("Source-specific parsing requires reviewed permission and tests.")


async def fetch_adapters(adapters: Sequence[SourceAdapter], *, concurrency: int = 2) -> list[FetchResponse | Exception]:
    """Fetch a reviewed adapter set with bounded concurrency and isolated failures."""
    if concurrency < 1:
        raise ValueError("concurrency must be positive")
    semaphore = asyncio.Semaphore(concurrency)

    async def fetch_one(adapter: SourceAdapter):
        async with semaphore:
            try:
                return await adapter.fetch()
            except Exception as exc:  # one unavailable source must not cancel others
                return exc

    return list(await asyncio.gather(*(fetch_one(adapter) for adapter in adapters)))