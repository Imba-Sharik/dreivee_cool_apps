import asyncio
import contextlib
import http.client
import json
import os
import ssl

from websockets.asyncio.client import connect
from websockets.exceptions import InvalidStatus


FRONTEND = "drive-assist.ru"
API = "api.drive-assist.ru"
DIRECT = "direct.drive-assist.ru"
FRONTEND_ORIGIN = f"https://{FRONTEND}"
API_DOCS = f"https://{API}/api/docs/"
TLS_CONTEXT = ssl.create_default_context(cafile=os.environ.get("SMOKE_CA_FILE"))


def request(host, path, *, method="GET", headers=None, https=True):
    connection = (
        http.client.HTTPSConnection(host, timeout=10, context=TLS_CONTEXT)
        if https else http.client.HTTPConnection(host, timeout=10)
    )
    with contextlib.closing(connection):
        connection.request(method, path, headers=headers or {})
        response = connection.getresponse()
        return response.status, response.headers, response.read()


def check_voice_environment():
    missing = [
        name for name in ("GROQ_API_KEY", "FISH_AUDIO_API_KEY", "OPENAI_API_KEY", "OPENAI_MODEL")
        if not os.environ.get(name, "").strip()
    ]
    assert not missing, ("missing Django environment variables", missing)
    print("Django voice configuration present")


def check_http():
    status, _, body = request(FRONTEND, "/")
    assert status == 200 and f'href="{API_DOCS}"'.encode() in body, (status, "frontend Swagger link")

    status, headers, _ = request(FRONTEND, "/", https=False)
    assert status in (301, 307, 308) and headers["Location"] == f"{FRONTEND_ORIGIN}/", (
        status, "HTTP to HTTPS redirect"
    )
    status, headers, _ = request(f"www.{FRONTEND}", "/smoke-check?probe=1")
    assert status in (301, 307, 308) and headers["Location"] == (
        f"{FRONTEND_ORIGIN}/smoke-check?probe=1"
    ), (status, "www redirect")

    status, headers, body = request(API, "/api/health/", headers={"X-Forwarded-Proto": "http"})
    assert status == 200 and json.loads(body) == {"status": "ok"}, (status, "API readiness")
    assert "no-store" in headers.get("Cache-Control", ""), "API cache control"

    for origin, allowed in ((FRONTEND_ORIGIN, True), ("https://invalid.example", False)):
        status, headers, _ = request(
            API, "/api/health/", method="OPTIONS",
            headers={"Origin": origin, "Access-Control-Request-Method": "GET"},
        )
        assert status == 200, (status, "CORS preflight")
        assert headers["Access-Control-Allow-Origin"] == (origin if allowed else None), origin

    status, headers, _ = request(
        API, "/api/health/", method="POST", headers={"Origin": FRONTEND_ORIGIN},
    )
    assert status == 405, (status, "health endpoint must reject POST")
    allowed_methods = {method.strip() for method in headers.get("Allow", "").split(",")}
    assert "GET" in allowed_methods and "POST" not in allowed_methods, headers.get("Allow")
    print("HTTPS, www redirect, API readiness, CORS and health HTTP methods OK")


def check_direct():
    status, _, body = request(DIRECT, "/health")
    assert status == 200 and json.loads(body) == {"status": "ok"}, (status, "direct diagnostic readiness")
    status, headers, body = request(DIRECT, "/test/1kb", headers={"Accept-Encoding": "identity"})
    assert status == 200 and len(body) == 1024, (status, len(body), "direct diagnostic fixture")
    assert "no-store" in headers.get("Cache-Control", "")
    print("Direct diagnostic host and static fixture OK")


async def check_websocket():
    url = f"wss://{API}/ws/health/"
    async with connect(url, ssl=TLS_CONTEXT, origin=FRONTEND_ORIGIN, proxy=None) as socket:
        message = await asyncio.wait_for(socket.recv(), timeout=5)
        assert json.loads(message) == {"status": "ok"}, "WebSocket health message"
    try:
        async with connect(url, ssl=TLS_CONTEXT, origin="https://invalid.example", proxy=None):
            raise AssertionError("WebSocket accepted an unapproved Origin")
    except InvalidStatus as error:
        assert error.response.status_code == 403, error.response.status_code
    print("WebSocket upgrade, health message and Origin validation OK")


if __name__ == "__main__":
    check_voice_environment()
    check_http()
    asyncio.run(check_websocket())
    if os.environ.get("SMOKE_DIRECT") == "1":
        check_direct()
