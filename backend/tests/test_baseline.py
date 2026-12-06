import json
import os
import shutil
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
OTHER_SHA = "fedcba9876543210fedcba9876543210fedcba98"


@pytest.fixture(scope="module")
def packaged_backend(tmp_path_factory):
    destination = tmp_path_factory.mktemp("release") / "backend"
    result = subprocess.run(
        [sys.executable, "build_release.py", str(destination)], cwd=BACKEND,
        env={**os.environ, "RELEASE_SHA": SHA}, capture_output=True, text=True, timeout=5,
    )
    assert result.returncode == 0, result.stderr
    return destination


@pytest.fixture
def settings_env(monkeypatch, empty_database, packaged_backend):
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("PUBLIC_ORIGIN", "https://poll.test")
    monkeypatch.setenv("DATABASE_URL", empty_database)
    monkeypatch.delenv("RELEASE_SHA", raising=False)
    monkeypatch.setattr("app.settings.PACKAGED_REVISION", packaged_backend / "app/release-sha")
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
    "missing", ["PUBLIC_ORIGIN", "DATABASE_URL"]
)
def test_production_startup_names_missing_settings(settings_env, monkeypatch, missing, packaged_backend):
    monkeypatch.delenv(missing)
    result = subprocess.run(
        [sys.executable, "-m", "app"],
        cwd=packaged_backend,
        capture_output=True,
        text=True,
        timeout=5,
    )
    assert result.returncode != 0
    diagnostic = result.stdout + result.stderr
    assert missing in diagnostic
    assert settings_env not in diagnostic


def test_invalid_settings_do_not_echo_values(settings_env, monkeypatch, packaged_backend):
    private = "baseline-private-setting-value"
    monkeypatch.setenv("DATABASE_URL", f"not-postgres-{private}")
    monkeypatch.setenv("PUBLIC_ORIGIN", "http://poll.test")
    result = subprocess.run(
        [sys.executable, "-m", "app"],
        cwd=packaged_backend,
        capture_output=True,
        text=True,
        timeout=5,
    )
    diagnostic = result.stdout + result.stderr
    assert result.returncode != 0
    assert all(key in diagnostic for key in ("DATABASE_URL", "PUBLIC_ORIGIN"))
    assert private not in diagnostic
    assert "http://poll.test" not in diagnostic


def startup_environment():
    env = {
        **os.environ,
        "APP_ENV": "production",
        "DATABASE_URL": "postgresql://quick_poll@127.0.0.1/quick_poll",
        "PUBLIC_ORIGIN": "https://poll.test",
    }
    env.pop("RELEASE_SHA", None)
    return env


def request_version(directory, env):
    probe = """
import json
from fastapi.testclient import TestClient
from app.main import create_app

with TestClient(create_app()) as client:
    response = client.get('/api/version')
    assert response.status_code == 200
    assert response.headers['cache-control'] == 'no-store'
    print(json.dumps(response.json()))
"""
    result = subprocess.run(
        [sys.executable, "-c", probe], cwd=directory, env=env,
        capture_output=True, text=True, timeout=5,
    )
    assert result.returncode == 0, result.stderr
    return json.loads(result.stdout.splitlines()[-1])


def test_packaged_revision_survives_restarts_with_a_different_environment(packaged_backend):
    env = startup_environment()
    for runtime in (env, {**env, "RELEASE_SHA": OTHER_SHA}):
        assert request_version(packaged_backend, runtime) == {"sha": SHA}


def test_local_development_uses_the_checkout_revision():
    env = {**startup_environment(), "APP_ENV": "development", "RELEASE_SHA": SHA}
    assert request_version(BACKEND, env) == {"sha": SHA}


@pytest.mark.parametrize("stamp", [None, "invalid-build-revision-value"])
def test_production_rejects_missing_or_invalid_stamp(packaged_backend, tmp_path, stamp):
    package = shutil.copytree(packaged_backend, tmp_path / "backend")
    revision = package / "app/release-sha"
    if stamp is None:
        revision.unlink()
    else:
        revision.write_text(stamp, encoding="utf-8")

    result = subprocess.run(
        [sys.executable, "-m", "app", "--port", "0"], cwd=package,
        env={**startup_environment(), "RELEASE_SHA": OTHER_SHA},
        capture_output=True, text=True, timeout=5,
    )
    assert result.returncode != 0
    diagnostic = result.stdout + result.stderr
    assert "RELEASE_SHA" in diagnostic
    assert OTHER_SHA not in diagnostic
    if stamp is not None:
        assert stamp not in diagnostic


@pytest.mark.parametrize("build_sha", [None, "0" * 40, "invalid-build-revision-value"])
def test_packaging_rejects_missing_or_invalid_revision(tmp_path, build_sha):
    env = startup_environment()
    if build_sha is not None:
        env["RELEASE_SHA"] = build_sha
    destination = tmp_path / "backend"
    result = subprocess.run(
        [sys.executable, "build_release.py", str(destination)], cwd=BACKEND,
        env=env, capture_output=True, text=True, timeout=5,
    )
    assert result.returncode != 0
    assert "RELEASE_SHA" in result.stderr
    assert not destination.exists()
    if build_sha is not None:
        assert build_sha not in result.stderr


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
