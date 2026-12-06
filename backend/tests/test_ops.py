import os
import runpy
import shutil
import stat
import subprocess
import urllib.parse
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

import psycopg

ROOT = Path(__file__).resolve().parents[2]


def run(*args, cwd=ROOT, env=None):
    return subprocess.run(
        args, cwd=cwd, env=env, capture_output=True, text=True, timeout=30
    )


def internal_url(url):
    if not os.environ.get("QUICK_POLL_TEST_POSTGRES_CONTAINER"):
        return url
    parts = urlsplit(url)
    return urlunsplit(parts._replace(netloc=f"{parts.netloc.rsplit('@', 1)[0]}@127.0.0.1:5432"))


def restore(archive, url):
    command = ["pg_restore", "--exit-on-error", "--no-owner", "--dbname", internal_url(url)]
    container = os.environ.get("QUICK_POLL_TEST_POSTGRES_CONTAINER")
    if container:
        command = ["docker", "exec", "-i", container, *command]
    return subprocess.run(command, input=archive.read_bytes(), capture_output=True, timeout=30)


def test_backup_accepts_database_urls_without_query_parameters(monkeypatch):
    parse_qsl = urllib.parse.parse_qsl

    def parse_qsl_on_python_39(query, **kwargs):
        # The macOS release runner rejects an empty query in strict mode.
        if not query and kwargs.get("strict_parsing"):
            raise ValueError("bad query field: ''")
        return parse_qsl(query, **kwargs)

    monkeypatch.setattr(urllib.parse, "parse_qsl", parse_qsl_on_python_39)
    database_parameters = runpy.run_path(str(ROOT / "ops/release_commands.py"))["database_parameters"]
    defaults = {
        "host": "127.0.0.1",
        "port": "5432",
        "user": "backup",
        "dbname": "polls",
        "connect_timeout": "5",
    }
    for suffix, options in [("", {}), ("?", {}), ("?sslmode=require", {"sslmode": "require"})]:
        monkeypatch.setenv("DATABASE_URL", f"postgresql://backup@127.0.0.1/polls{suffix}")
        assert database_parameters() == ({**defaults, **options}, None)


def test_migrated_backup_restores_to_a_separate_database(tmp_path, empty_database):
    url = os.environ["DATABASE_URL"]
    with psycopg.connect(url) as db:
        expected = db.execute("SELECT version_num FROM alembic_version").fetchone()
        assert expected
    command_env = {
        **os.environ,
        "DATABASE_URL": internal_url(url),
        "BACKUP_DIR": str(tmp_path),
    }
    for _ in range(2):
        result = run("bash", "ops/backup", env=command_env)
        assert result.returncode == 0, result.stderr
        assert url not in result.stdout + result.stderr
    archives = list(tmp_path.iterdir())
    assert len(archives) == 2
    for archive in archives:
        assert archive.suffix == ".dump"
        assert stat.S_IMODE(archive.stat().st_mode) == 0o600
    assert restore(archives[0], empty_database).returncode == 0
    with psycopg.connect(empty_database) as db:
        assert db.execute("SELECT version_num FROM alembic_version").fetchone() == expected


def test_backup_failure_never_publishes_an_archive(tmp_path):
    url = "postgresql://probe:baseline-private-backup@127.0.0.1:1/unavailable"
    env = {**os.environ, "DATABASE_URL": url, "BACKUP_DIR": str(tmp_path)}
    failed = run("bash", "ops/backup", env=env)
    assert failed.returncode != 0
    assert "baseline-private-backup" not in failed.stdout + failed.stderr
    assert not list(tmp_path.iterdir())

    for setting in ("DATABASE_URL", "BACKUP_DIR"):
        missing = run("bash", "ops/backup", env={k: v for k, v in env.items() if k != setting})
        assert missing.returncode != 0
        assert setting in missing.stderr


def test_local_commands_refuse_production_and_mail_is_empty(tmp_path):
    for command in ("sample-data", "read-messages"):
        result = run("bash", f"ops/{command}", env={**os.environ, "APP_ENV": "production"})
        assert result.returncode != 0
        assert "production" in result.stderr
    result = run(
        "bash",
        "ops/read-messages",
        env={**os.environ, "APP_ENV": "development", "OUTBOX_DIR": str(tmp_path)},
    )
    assert result.returncode == 0
    assert "empty" in result.stdout.lower()


def test_first_release_only_merges_after_an_empty_database_backup(tmp_path, new_database):
    # The kit launcher is real. Its Git remote and GitHub CLI both stay in this fixture.
    empty_database = new_database()
    sandbox = tmp_path / "repo"
    sandbox.mkdir()
    remote = tmp_path / "origin.git"
    for args in [
        ("init", "--bare", str(remote)),
        ("init", "-b", "release"),
        ("-c", "user.name=Release test", "-c", "user.email=release@test.invalid",
         "commit", "--allow-empty", "-m", "Empty release"),
        ("remote", "add", "origin", str(remote)),
        ("push", "origin", "release"),
        ("switch", "-c", "main"),
    ]:
        assert run("git", *args, cwd=sandbox).returncode == 0
    for path in ("release", "release.config"):
        shutil.copy2(ROOT / path, sandbox / path)
    shutil.copytree(ROOT / "ops", sandbox / "ops")
    revisions = sandbox / "backend" / "migrations" / "versions"
    revisions.mkdir(parents=True)
    (revisions / "first.py").write_text("# First migration\n")
    assert run("git", "add", ".", cwd=sandbox).returncode == 0
    assert run(
        "git", "-c", "user.name=Release test", "-c", "user.email=release@test.invalid",
        "commit", "-m", "Add first migration", cwd=sandbox,
    ).returncode == 0
    assert run("git", "push", "origin", "main", cwd=sandbox).returncode == 0
    head = run("git", "rev-parse", "HEAD", cwd=sandbox).stdout.strip()
    assert "release.deploy=no" in (sandbox / "release.config").read_text()

    tools = tmp_path / "bin"
    tools.mkdir()
    fake_gh = tools / "gh"
    fake_gh.write_text(
        '#!/usr/bin/env bash\n'
        'set -eu\n'
        'case "$2" in\n'
        'list) printf "1\\t%s\\thttps://example.invalid/pr/1\\n" "$TEST_HEAD" ;;\n'
        'view) if [[ $5 == body ]]; then printf "<!-- pod-release-head: %s -->\\n" "$TEST_HEAD"; '
        'else git rev-parse HEAD; fi ;;\n'
        'merge) find "$BACKUP_DIR" -name "*.dump" | grep -q .; '
        'touch "$TEST_MERGED"; git push origin main:release ;;\n'
        '*) exit 1 ;;\n'
        'esac\n'
    )
    fake_gh.chmod(0o700)
    backups = tmp_path / "backups"
    backups.mkdir()
    merged = tmp_path / "merged"
    env = {
        **os.environ,
        "PATH": f"{tools}{os.pathsep}{os.environ['PATH']}",
        "BACKUP_DIR": str(backups),
        "TEST_HEAD": head,
        "TEST_MERGED": str(merged),
    }
    env.pop("DATABASE_URL", None)
    result = run("bash", "release", "merge", cwd=sandbox, env=env)
    assert result.returncode != 0
    assert "DATABASE_URL" in result.stderr
    assert "pull request not merged" in result.stderr
    assert not merged.exists()
    assert not list(backups.iterdir())

    env["DATABASE_URL"] = internal_url(empty_database) + "_missing"
    result = run("bash", "release", "merge", cwd=sandbox, env=env)
    assert result.returncode != 0
    assert "pull request not merged" in result.stderr
    assert not merged.exists()
    assert not list(backups.iterdir())

    env["DATABASE_URL"] = internal_url(empty_database)
    result = run("bash", "release", "merge", cwd=sandbox, env=env)
    assert result.returncode == 0, result.stderr
    assert merged.exists()
    archive, = backups.iterdir()
    assert stat.S_IMODE(archive.stat().st_mode) == 0o600
    target = new_database()
    assert restore(archive, target).returncode == 0
    with psycopg.connect(target) as db:
        assert db.execute("SELECT to_regclass('alembic_version')").fetchone() == (None,)
