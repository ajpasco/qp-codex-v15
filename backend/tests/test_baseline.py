import json
import subprocess
import sys
from pathlib import Path
from threading import Event
from time import monotonic
from uuid import UUID

import psycopg
import pytest
from fastapi.testclient import TestClient

BACKEND = Path(__file__).resolve().parents[1]
SHA = "0123456789abcdef0123456789abcdef01234567"


@pytest.fixture
def settings_env(monkeypatch, empty_database):
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("PUBLIC_ORIGIN", "https://poll.test")
    monkeypatch.setenv("DATABASE_URL", empty_database)
    monkeypatch.setenv("RELEASE_SHA", SHA)
    return empty_database


def migrate():
    result = subprocess.run(
        ["alembic", "upgrade", "head"], cwd=BACKEND, capture_output=True, text=True
    )
    assert result.returncode == 0, result.stderr


def test_readiness_checks_migration_and_bounds_database_wait(settings_env):
    from app.main import create_app

    with TestClient(create_app()) as client:
        assert client.get("/api/health").status_code == 503
        migrate()
        healthy = client.get("/api/health")
        assert healthy.status_code == 200
        assert healthy.json() == {"status": "ok"}
        assert healthy.headers["cache-control"] == "no-store"

        with psycopg.connect(settings_env) as db:
            db.execute("UPDATE alembic_version SET version_num = 'unexpected'")
        assert client.get("/api/health").status_code == 503
        with psycopg.connect(settings_env) as db:
            db.execute("LOCK TABLE alembic_version IN ACCESS EXCLUSIVE MODE")
            start = monotonic()
            slow = client.get("/api/health")
            assert slow.status_code == 503
            assert monotonic() - start < 4

        version = client.get("/api/version")
        assert version.json() == {"sha": SHA}
        assert version.headers["cache-control"] == "no-store"


def test_connection_failure_and_request_logs(settings_env, monkeypatch, capsys):
    from app.main import create_app

    private = "baseline-private-log-value"
    monkeypatch.setenv(
        "DATABASE_URL", f"postgresql://probe:{private}@127.0.0.1:1/unavailable"
    )
    with TestClient(create_app()) as client:
        start = monotonic()
        failure = client.get(f"/api/health?query={private}", headers={"x-private": private})
        assert monotonic() - start < 4
        assert failure.status_code == 503
        assert failure.json() == {"status": "unavailable"}
        assert client.get(f"/{private}").status_code == 404
    logs = capsys.readouterr().out
    assert private not in logs
    events = [json.loads(line) for line in logs.splitlines()]
    assert len(events) == 2
    assert events[0]["request_id"] == failure.headers["x-request-id"]
    UUID(events[0]["request_id"])
    assert events[0]["route"] == "/api/health"
    assert events[0]["status"] == 503
    assert events[0]["duration_ms"] >= 0
    assert events[1]["route"] == "unmatched"


def test_readiness_deadline_includes_connection_setup(settings_env, monkeypatch):
    from app.main import create_app

    migrate()
    connecting = Event()
    resume = Event()
    app = create_app()
    with TestClient(app) as client:
        connect = app.state.engine.dialect.connect

        def delayed_connect(*args, **kwargs):
            connecting.set()
            resume.wait(5)
            return connect(*args, **kwargs)

        monkeypatch.setattr(app.state.engine.dialect, "connect", delayed_connect)
        try:
            start = monotonic()
            response = client.get("/api/health")
            assert connecting.is_set()
            assert monotonic() - start < 4
            assert response.status_code == 503
            assert response.json() == {"status": "unavailable"}
        finally:
            resume.set()

        assert client.get("/api/health").status_code == 200


@pytest.mark.parametrize(
    "missing", ["PUBLIC_ORIGIN", "DATABASE_URL", "RELEASE_SHA"]
)
def test_production_startup_names_missing_settings(settings_env, monkeypatch, missing):
    monkeypatch.delenv(missing)
    result = subprocess.run(
        [sys.executable, "-m", "app"],
        cwd=BACKEND,
        capture_output=True,
        text=True,
        timeout=5,
    )
    assert result.returncode != 0
    diagnostic = result.stdout + result.stderr
    assert missing in diagnostic
    assert settings_env not in diagnostic


def test_invalid_settings_do_not_echo_values(settings_env, monkeypatch):
    private = "baseline-private-setting-value"
    monkeypatch.setenv("DATABASE_URL", f"not-postgres-{private}")
    monkeypatch.setenv("PUBLIC_ORIGIN", "http://poll.test")
    monkeypatch.setenv("RELEASE_SHA", "0" * 40)
    result = subprocess.run(
        [sys.executable, "-m", "app"],
        cwd=BACKEND,
        capture_output=True,
        text=True,
        timeout=5,
    )
    diagnostic = result.stdout + result.stderr
    assert result.returncode != 0
    assert all(key in diagnostic for key in ("DATABASE_URL", "PUBLIC_ORIGIN", "RELEASE_SHA"))
    assert private not in diagnostic
    assert "http://poll.test" not in diagnostic
    assert "0" * 40 not in diagnostic


@pytest.mark.parametrize(
    ("name", "value"),
    [
        ("PUBLIC_ORIGIN", "https://example.com."),
        ("DATABASE_URL", "postgresql://probe@placeholder.invalid./quick_poll"),
    ],
)
def test_production_startup_rejects_qualified_placeholder_hosts(
    settings_env, monkeypatch, name, value
):
    from app.main import create_app

    monkeypatch.setenv(name, value)
    with pytest.raises(SystemExit, match=f"^Invalid or missing settings: {name}$"):
        create_app()


def test_readiness_accepts_a_successor_that_supports_the_running_package(settings_env):
    from app.main import create_app

    migrate()
    with TestClient(create_app()) as client:
        assert client.get("/api/health").status_code == 200

        with psycopg.connect(settings_env) as db:
            packaged_revision, = db.execute("SELECT version_num FROM alembic_version").fetchone()
            # Simulate a migration committing the new head and its compatibility together.
            db.execute("CREATE TABLE rollout_example (id integer PRIMARY KEY)")
            db.execute("""
                CREATE TABLE IF NOT EXISTS schema_compatibility (
                    installed_revision varchar(32), compatible_revision varchar(32),
                    PRIMARY KEY (installed_revision, compatible_revision)
                )
                """)
            db.execute("UPDATE alembic_version SET version_num = 'rollout_successor'")
            db.execute(
                "INSERT INTO schema_compatibility VALUES ('rollout_successor', %s)",
                (packaged_revision,),
            )
        assert client.get("/api/health").status_code == 200

        with psycopg.connect(settings_env) as db:
            db.execute("UPDATE alembic_version SET version_num = 'undeclared_successor'")
        assert client.get("/api/health").status_code == 503
