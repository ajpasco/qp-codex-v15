"""Host-independent release commands. Diagnostics never include connection or origin values."""

import json
import os
import re
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import parse_qsl, unquote, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from uuid import uuid4

LOOPBACK = {"localhost", "127.0.0.1", "::1"}
PLACEHOLDER_HOSTS = {"example.com", "example.net", "example.org", "your-domain", "your-host"}
PLACEHOLDERS = {"change-me", "changeme", "placeholder", "replace-me", "your-password"}


class CheckError(Exception):
    pass


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def setting(name):
    value = os.environ.get(name, "")
    if not value.strip() or value.lower() in PLACEHOLDERS or "<" in value or ">" in value:
        raise CheckError(f"Invalid or missing setting: {name}")
    return value


def placeholder_host(value):
    name = value.rstrip(".")
    return name in PLACEHOLDER_HOSTS or name.endswith((".example", ".invalid"))


def database_parameters():
    url = setting("DATABASE_URL")
    try:
        parts = urlsplit(url)
        if (
            parts.scheme not in {"postgres", "postgresql"}
            or not parts.hostname
            or placeholder_host(parts.hostname)
            or not parts.username
            or not parts.path[1:]
            or parts.fragment
            or parts.port == 0
        ):
            raise ValueError
        parameters = {
            "host": parts.hostname,
            "port": str(parts.port or 5432),
            "user": unquote(parts.username),
            "dbname": unquote(parts.path[1:]),
        }
        password = unquote(parts.password) if parts.password is not None else None
        if password is not None and (
            password.lower() in PLACEHOLDERS
            or re.fullmatch(r"<[a-zA-Z_][a-zA-Z0-9 _-]*>", password)
            or "\0" in password
        ):
            raise ValueError
        if parts.query:
            for key, value in parse_qsl(parts.query, keep_blank_values=True, strict_parsing=True):
                if key in {*parameters, "service", "hostaddr", "password"}:
                    raise ValueError
                parameters[key] = value
        for key, value in parameters.items():
            if (
                not re.fullmatch(r"[a-z][a-z_0-9]*", key)
                or value != value.strip()
                or any(ord(char) < 32 or ord(char) == 127 for char in value)
                or value.lower() in PLACEHOLDERS
                or "<" in value
                or ">" in value
            ):
                raise ValueError
        parameters["connect_timeout"] = parameters.get("connect_timeout", "5")
        return parameters, password
    except ValueError:
        raise CheckError("Invalid setting: DATABASE_URL") from None


def backup():
    parameters, password = database_parameters()
    destination = Path(setting("BACKUP_DIR"))
    if not destination.is_dir() or not os.access(destination, os.W_OK):
        raise CheckError("BACKUP_DIR must be a writable backup directory")

    os.umask(0o077)
    try:
        with (
            TemporaryDirectory(prefix="quick-poll-connection-") as connection,
            TemporaryDirectory(prefix=".quick-poll-", dir=destination) as scratch,
        ):
            service = Path(connection) / "pg-service"
            service.write_text(
                "[quick_poll_backup]\n"
                + "".join(f"{key}={value}\n" for key, value in parameters.items()),
                encoding="utf-8",
            )
            archive = Path(scratch) / "archive"
            env = {key: value for key, value in os.environ.items() if not key.startswith("PG")}
            env.pop("DATABASE_URL", None)
            env.update(PGSERVICEFILE=str(service), LC_ALL="C")
            if password is not None:
                env["PGPASSWORD"] = password
            with archive.open("xb") as output:
                result = subprocess.run(
                    ["pg_dump", "--dbname=service=quick_poll_backup", "--format=custom", "--no-password"],
                    env=env,
                    stdout=output,
                    stderr=subprocess.DEVNULL,
                    check=False,
                )
                if result.returncode or output.tell() == 0:
                    raise CheckError("PostgreSQL dump failed. Check database access and pg_dump.")
                output.flush()
                os.fsync(output.fileno())

            stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
            name = f"quick-poll-{stamp}-{uuid4().hex}.dump"
            os.link(archive, destination / name)
    except OSError:
        raise CheckError("Backup failed. Check BACKUP_DIR and pg_dump.") from None
    print(name)


def public_origin():
    value = setting("PUBLIC_ORIGIN")
    try:
        origin = urlsplit(value)
        local_http = origin.scheme == "http" and origin.hostname in LOOPBACK
        if (
            (origin.scheme != "https" and not local_http)
            or not origin.hostname
            or placeholder_host(origin.hostname)
            or origin.username is not None
            or origin.port == 0
            or value != f"{origin.scheme}://{origin.netloc}"
            or any(char.isspace() for char in value)
        ):
            raise ValueError
        return value
    except ValueError:
        raise CheckError("Invalid setting: PUBLIC_ORIGIN") from None


def fetch(origin, path, media_type, require_no_store=False):
    request = Request(
        f"{origin}{path}?probe={uuid4().hex}",
        headers={"Cache-Control": "no-cache, no-store", "Pragma": "no-cache"},
    )
    try:
        with build_opener(NoRedirect).open(request, timeout=4) as response:
            if response.status != 200 or response.headers.get_content_type() != media_type:
                raise ValueError
            if require_no_store:
                cache = response.headers.get("Cache-Control", "").lower().split(",")
                if "no-store" not in {directive.strip() for directive in cache}:
                    raise ValueError
            return response.read(65536)
    except (OSError, ValueError):
        raise CheckError(f"Public request failed for {path}") from None


def fetch_json(origin, path, require_no_store=False):
    body = fetch(origin, path, "application/json", require_no_store)
    try:
        data = json.loads(body)
        if not isinstance(data, dict):
            raise ValueError
        return data
    except ValueError:
        raise CheckError(f"Invalid response for {path}") from None


def deployed_commit():
    origin = public_origin()
    revisions = []
    for path in ("/version", "/api/version"):
        revision = fetch_json(origin, path, require_no_store=True).get("sha")
        if (
            not isinstance(revision, str)
            or not re.fullmatch(r"[a-f0-9]{40}", revision)
            or revision == "0" * 40
        ):
            raise CheckError(f"Invalid revision for {path}")
        revisions.append(revision)
    if revisions[0] != revisions[1]:
        raise CheckError("Frontend and API revisions differ")
    print(revisions[0])


def live_check():
    origin = public_origin()
    if b"Quick Poll" not in fetch(origin, "/", "text/html"):
        raise CheckError("Quick Poll home page is missing at /")
    if fetch_json(origin, "/api/health").get("status") != "ok":
        raise CheckError("Database is unavailable at /api/health")
    print("Quick Poll home and database are ready")


if __name__ == "__main__":
    commands = {"backup": backup, "deployed-commit": deployed_commit, "live-check": live_check}
    try:
        commands[sys.argv[1]]()
    except CheckError as exc:
        sys.exit(str(exc))
