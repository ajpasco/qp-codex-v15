import os
import subprocess
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

import pytest

ROOT = Path(__file__).resolve().parents[2]
SHA = "9876543210fedcba9876543210fedcba9876543210"
OTHER_SHA = "1234567890abcdef1234567890abcdef12345678"


def command(name, origin):
    return subprocess.run(
        ["bash", f"ops/{name}"], cwd=ROOT,
        env={**os.environ, "PUBLIC_ORIGIN": origin},
        capture_output=True, text=True, timeout=15,
    )


@pytest.fixture
def public_server():
    requests = []

    class Handler(BaseHTTPRequestHandler):
        responses = {
            "/": (200, "text/html", "<h1>Quick Poll</h1>"),
            "/api/health": (200, "application/json", '{"status":"ok"}'),
            "/version": (200, "application/json", f'{{"sha":"{SHA}"}}'),
            "/api/version": (200, "application/json", f'{{"sha":"{SHA}"}}'),
        }

        def do_GET(self):
            path = self.path.split("?", 1)[0]
            requests.append((path, self.headers.get("Cache-Control")))
            status, content_type, body = self.responses[path]
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body.encode())

        def log_message(self, *_args):
            pass

    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        yield f"http://127.0.0.1:{server.server_port}", Handler.responses, requests
        server.shutdown()
        thread.join()


def test_release_verifies_public_origin(public_server):
    origin, responses, requests = public_server
    revision = command("deployed-commit", origin)
    assert revision.returncode == 0, revision.stderr
    assert revision.stdout.strip() == SHA
    assert {path for path, _ in requests} == {"/version", "/api/version"}
    assert all(header and "no-cache" in header for _, header in requests)
    assert command("live-check", origin).returncode == 0
    assert {path for path, _ in requests} >= {"/", "/api/health"}

    responses["/api/version"] = (200, "application/json", f'{{"sha":"{OTHER_SHA}"}}')
    revision = command("deployed-commit", origin)
    assert revision.returncode != 0
    assert revision.stdout == ""
    assert SHA not in revision.stderr and OTHER_SHA not in revision.stderr


@pytest.mark.parametrize("path", ["/", "/api/health"])
def test_release_rejects_unhealthy_origin(public_server, path):
    origin, responses, _ = public_server
    responses[path] = (503, "text/plain", "unavailable")
    result = command("live-check", origin)
    assert result.returncode != 0
    assert path in result.stderr
    assert result.stdout == ""
