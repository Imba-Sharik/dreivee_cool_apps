"""Loopback integration tests for the shipped Caddy configuration."""

import base64
import hashlib
import http.client
import http.server
import json
import os
from pathlib import Path
import socket
import ssl
import subprocess
import tempfile
import threading
import time
import unittest


ROOT = Path(__file__).resolve().parents[1]
WEB, WWW, API, STATUS = ("drive-assist.ru", "www.drive-assist.ru", "api.drive-assist.ru", "status.drive-assist.ru")
TOKEN = "fixture-token"


class FixtureOrigin(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *_):
        pass

    def do_GET(self):
        if self.path == "/ws/health/":
            key = self.headers["Sec-WebSocket-Key"] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
            accept = base64.b64encode(hashlib.sha1(key.encode()).digest()).decode()
            self.send_response(101)
            self.send_header("Connection", "Upgrade")
            self.send_header("Upgrade", "websocket")
            self.send_header("Sec-WebSocket-Accept", accept)
            self.end_headers()
            self.wfile.write(b'\x81\x0f{"status":"ok"}')
            self.wfile.flush()
            self.close_connection = True
            return
        data = json.dumps({
            "host": self.headers.get("Host"),
            "origin": self.headers.get("Origin"),
            "token": self.headers.get_all("X-Drivee-Pilot-Token"),
            "forwarded": self.headers.get("Forwarded"),
            "forwarded_for": self.headers.get("X-Forwarded-For"),
        }).encode()
        self.send_response(200)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("Content-Length", "0")))
        if body != b"{}":
            self.send_error(400)
            return
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Transfer-Encoding", "chunked")
        self.end_headers()
        for event in (b"event: transcript\ndata: {}\n\n", b"event: answer\ndata: {}\n\n"):
            self.wfile.write(f"{len(event):x}\r\n".encode() + event + b"\r\n")
            self.wfile.flush()
            if event.startswith(b"event: transcript"):
                time.sleep(0.7)
        self.wfile.write(b"0\r\n\r\n")

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", self.headers["Origin"])
        self.end_headers()


class LoopbackHTTPS(http.client.HTTPSConnection):
    def __init__(self, host, port, context):
        super().__init__(host, context=context, timeout=4)
        self.loopback_port = port

    def connect(self):
        raw = socket.create_connection(("127.0.0.1", self.loopback_port), self.timeout)
        self.sock = self._context.wrap_socket(raw, server_hostname=self.host)


class EdgePilotTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        temp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(temp.cleanup)
        work = Path(temp.name)
        for folder in ("server", "client"):
            (work / folder).mkdir()

        def openssl(*args):
            subprocess.run(["openssl", *args], cwd=work, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

        openssl("req", "-new", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
                "-subj", "/CN=Drivee Pilot Test CA", "-keyout", "ca.key", "-out", "client/ca.pem")
        for folder, ext in (
            ("server", "extendedKeyUsage=serverAuth\nsubjectAltName=" + ",".join(f"DNS:{host}" for host in (WEB, WWW, API, STATUS))),
            ("client", "extendedKeyUsage=clientAuth"),
        ):
            extensions = work / folder / "ext"
            extensions.write_text(ext + "\n")
            openssl("req", "-new", "-newkey", "rsa:2048", "-nodes", "-subj", f"/CN={folder}",
                    "-keyout", f"{folder}/privkey.pem", "-out", f"{folder}/req.pem")
            openssl("x509", "-req", "-in", f"{folder}/req.pem", "-CA", "client/ca.pem", "-CAkey", "ca.key",
                    "-CAcreateserial", "-days", "1", "-extfile", str(extensions), "-out", f"{folder}/fullchain.pem")

        cls.public_tls = ssl.create_default_context(cafile=str(work / "client/ca.pem"))
        cls.pilot_tls = ssl.create_default_context(cafile=str(work / "client/ca.pem"))
        cls.pilot_tls.load_cert_chain(work / "client/fullchain.pem", work / "client/privkey.pem")
        origin = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FixtureOrigin)
        server_tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        server_tls.load_cert_chain(work / "server/fullchain.pem", work / "server/privkey.pem")
        origin.socket = server_tls.wrap_socket(origin.socket, server_side=True)
        threading.Thread(target=origin.serve_forever, daemon=True).start()
        cls.addClassCleanup(origin.server_close)
        cls.addClassCleanup(origin.shutdown)
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            cls.port = sock.getsockname()[1]
        (work / "origin-auth.caddy").write_text(f"header_up X-Drivee-Pilot-Token {TOKEN}\n")
        config = (ROOT / "monitoring/edge-pilot/pilot.caddy").read_text()
        config = config.replace("/config/drivee-edge-pilot", str(work))
        config = config.replace("https://94.183.159.195:443", f"https://127.0.0.1:{origin.server_port}")
        config = config.replace("network_proxy none", f"network_proxy none\n\t\ttls_trust_pool file {work}/client/ca.pem")
        caddyfile = work / "Caddyfile"
        caddyfile.write_text(
            "{\n\tadmin off\n\tauto_https disable_redirects\n\tdefault_bind 127.0.0.1\n"
            f"\thttps_port {cls.port}\n}}\n"
            f"{STATUS} {{\n\ttls {work}/server/fullchain.pem {work}/server/privkey.pem\n\trespond status\n}}\n"
            + config
        )
        log = (work / "caddy.log").open("w+")
        cls.addClassCleanup(log.close)
        process = subprocess.Popen(
            [os.environ.get("CADDY", "caddy"), "run", "--adapter", "caddyfile", "--config", str(caddyfile)],
            stdout=log, stderr=log, env={**os.environ, "XDG_DATA_HOME": str(work), "XDG_CONFIG_HOME": str(work)},
        )
        cls.addClassCleanup(process.wait, 5)
        cls.addClassCleanup(process.terminate)
        for _ in range(100):
            if process.poll() is not None:
                log.seek(0)
                raise RuntimeError(log.read())
            try:
                with socket.create_connection(("127.0.0.1", cls.port), timeout=0.1):
                    return
            except OSError:
                time.sleep(0.03)
        raise RuntimeError("Caddy did not start")

    def request(self, host, path="/", *, pilot=True, method="GET", headers=None, body=None):
        conn = LoopbackHTTPS(host, self.port, self.pilot_tls if pilot else self.public_tls)
        self.addCleanup(conn.close)
        conn.request(method, path, body=body, headers=headers or {})
        return conn.getresponse()

    def test_public_status_and_private_hosts(self):
        self.assertEqual(self.request(STATUS, pilot=False).read(), b"status")
        for host in (WEB, WWW, API):
            with self.subTest(host=host), self.assertRaises((ssl.SSLError, ConnectionError)):
                self.request(host, pilot=False)
        self.assertEqual(self.request(STATUS, pilot=False, headers={"Host": API}).status, 421)
        response = self.request(WWW, "/path?q=1")
        self.assertEqual((response.status, response.getheader("Location")), (308, f"https://{WEB}/path?q=1"))

    def test_origin_host_and_server_side_credentials(self):
        headers = {
            "X-Drivee-Pilot-Token": "client-forged", "Forwarded": "for=203.0.113.1",
            "X-Forwarded-For": "203.0.113.1", "Origin": f"https://{WEB}",
        }
        frontend = json.loads(self.request(WEB, headers=headers).read())
        self.assertEqual((frontend["host"], frontend["token"]), (WEB, None))
        api = json.loads(self.request(API, "/api/health/", headers=headers).read())
        self.assertEqual(api, {
            "host": API, "origin": f"https://{WEB}", "token": [TOKEN],
            "forwarded": None, "forwarded_for": "127.0.0.1",
        })
        self.assertEqual(self.request(API, "/dashboard").status, 404)
        self.assertEqual(self.request(API, "/api/voice/answer/", method="OPTIONS", headers=headers)
                         .getheader("Access-Control-Allow-Origin"), f"https://{WEB}")

    def test_browser_origin_is_required_for_mutations(self):
        path = "/api/voice/answer/"
        self.assertEqual(self.request(API, path, method="POST", body="{}").status, 403)
        for origin in ("null", "https://drive-assist.ru.example.com", "https://example.com"):
            with self.subTest(origin=origin):
                self.assertEqual(self.request(API, path, method="POST", headers={"Origin": origin}, body="{}").status, 403)

    def test_sse_delivers_first_event_before_end(self):
        response = self.request(API, "/api/voice/assistant/stream/", method="POST",
                                headers={"Origin": f"https://{WEB}"}, body="{}")
        start = time.monotonic()
        self.assertEqual(response.getheader("Content-Type"), "text/event-stream")
        self.assertEqual(response.readline(), b"event: transcript\n")
        self.assertLess(time.monotonic() - start, 0.6)
        self.assertIn(b"event: answer", response.read())
        self.assertGreater(time.monotonic() - start, 0.55)

    def test_api_upload_is_bounded_before_proxying(self):
        response = self.request(API, "/api/voice/transcribe/", method="POST",
                                headers={"Origin": f"https://{WEB}", "Content-Length": str(11534337)})
        self.assertEqual(response.status, 413)

    def test_websocket_upgrade(self):
        key = base64.b64encode(os.urandom(16)).decode()
        conn = self.pilot_tls.wrap_socket(socket.create_connection(("127.0.0.1", self.port), timeout=4), server_hostname=API)
        with conn, conn.makefile("rb") as stream:
            conn.sendall((
                f"GET /ws/health/ HTTP/1.1\r\nHost: {API}\r\nOrigin: https://{WEB}\r\n"
                f"Connection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n"
            ).encode())
            self.assertIn(b"101", stream.readline())
            while line := stream.readline():
                if line == b"\r\n":
                    break
            self.assertEqual(stream.read(17), b'\x81\x0f{"status":"ok"}')


if __name__ == "__main__":
    unittest.main()
