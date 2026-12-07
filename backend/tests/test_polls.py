import hashlib
import json
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from uuid import uuid4

import psycopg
import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient

from app.main import create_app


@pytest.fixture
def polls(monkeypatch, empty_database):
    monkeypatch.setenv("APP_ENV", "test")
    monkeypatch.setenv("PUBLIC_ORIGIN", "https://poll.test")
    monkeypatch.setenv("DATABASE_URL", empty_database)
    monkeypatch.setenv("RELEASE_SHA", "a" * 40)
    command.upgrade(Config("alembic.ini"), "head")
    with TestClient(create_app()) as client:
        yield client, empty_database


def submission(**fields):
    return {"share_id": str(uuid4()), "question": " When? ", "options": [" Late ", "Early"], **fields}


def credentials(*, saved=True):
    headers = {"X-Publish-Key": uuid4().hex + uuid4().hex}
    if saved:
        headers["X-Creator-Proof"] = uuid4().hex + uuid4().hex
    return headers


def counts(database):
    with psycopg.connect(database) as connection:
        return [
            connection.execute(f"SELECT count(*) FROM {table}").fetchone()[0]
            for table in ("polls", "options", "publish_receipts")
        ]


def test_publish_public_contract_order_privacy_and_cache(polls, capsys):
    client, database = polls
    payload = submission(question=" <b>When?</b> ")
    headers = credentials()
    share_id = payload["share_id"]
    response = client.post("/api/polls", json=payload, headers=headers)
    assert response.status_code == 201
    assert response.json() == {"share_url": f"/p/{share_id}"}
    assert response.headers["cache-control"] == "no-store"
    public = client.get(f"/api/polls/{share_id}")
    assert public.status_code == 200
    assert public.headers["cache-control"] == "no-store"
    snapshot = public.json()
    assert set(snapshot) == {"question", "revision", "options"}
    assert snapshot["question"] == "<b>When?</b>"
    assert snapshot["revision"] == 1
    assert all(set(option) == {"id", "label", "count"} for option in snapshot["options"])
    assert [(option["label"], option["count"]) for option in snapshot["options"]] == [
        ("Late", 0), ("Early", 0)
    ]
    assert len({option["id"] for option in snapshot["options"]}) == 2
    assert client.get(f"/api/polls/{uuid4()}").status_code == 404
    assert client.get("/api/polls/unknown").status_code == 404

    with psycopg.connect(database) as connection:
        proof, = connection.execute("SELECT creator_proof_digest FROM polls").fetchone()
        key, = connection.execute("SELECT publish_key_digest FROM publish_receipts").fetchone()
    assert proof == hashlib.sha256(headers["X-Creator-Proof"].encode()).hexdigest()
    assert key == hashlib.sha256(headers["X-Publish-Key"].encode()).hexdigest()
    logs = capsys.readouterr().out
    assert all(value not in logs + response.text + public.text for value in headers.values())
    assert share_id not in logs
    assert any(json.loads(line)["route"] == "/api/polls/{poll_id}" for line in logs.splitlines())


@pytest.mark.parametrize(("fields", "errors"), [
    ({"question": " ", "options": ["", "  "]}, {
        "question": "required", "options.0": "required", "options.1": "required",
    }),
    ({"question": "line\n ", "options": ["line\r ", "second"]}, {
        "question": "single_line", "options.0": "single_line",
    }),
    ({"question": "q" * 201, "options": ["o" * 81, "second"]}, {
        "question": "too_long", "options.0": "too_long",
    }),
    ({"options": [" North ", "nORTH"]}, {"options.1": "duplicate"}),
    ({"options": ["one"]}, {"options": "option_count"}),
    ({"options": [str(i) for i in range(6)]}, {"options": "option_count"}),
])
def test_invalid_publish_has_field_codes_and_no_writes(polls, fields, errors):
    client, database = polls
    response = client.post("/api/polls", json=submission(**fields), headers=credentials())
    assert response.status_code == 422
    assert response.json() == {"errors": errors}
    assert response.headers["cache-control"] == "no-store"
    assert counts(database) == [0, 0, 0]


def test_maximum_lengths_and_options_with_no_creator_proof(polls):
    client, database = polls
    question = "a" * 200
    options = [str(i) * 80 for i in range(5)]
    payload = submission(question=question, options=options)
    headers = credentials(saved=False)
    assert client.post("/api/polls", json=payload, headers=headers).status_code == 201
    headers["X-Creator-Proof"] = credentials()["X-Creator-Proof"]
    assert client.post("/api/polls", json=payload, headers=headers).status_code == 409
    with psycopg.connect(database) as connection:
        assert connection.execute("SELECT creator_proof_digest FROM polls").fetchone() == (None,)
    public = client.get(f"/api/polls/{payload['share_id']}").json()
    assert public["question"] == question
    assert [item["label"] for item in public["options"]] == options


def test_simultaneous_publish_and_lost_acknowledgement(polls):
    client, database = polls
    payload, headers = submission(), credentials()
    ready = Barrier(2, timeout=5)

    def publish():
        ready.wait()
        return client.post("/api/polls", json=payload, headers=headers)

    with ThreadPoolExecutor(max_workers=2) as workers:
        responses = list(workers.map(lambda _: publish(), range(2)))
    responses.append(client.post("/api/polls", json=payload, headers=headers))
    assert all(response.status_code in {200, 201} for response in responses)
    assert all(response.json() == {"share_url": f"/p/{payload['share_id']}"} for response in responses)
    changed = client.post("/api/polls", json={**payload, "question": "Another?"}, headers=headers)
    assert changed.status_code == 409
    assert counts(database) == [1, 2, 1]


def test_failed_option_write_rolls_back_the_poll_and_receipt(polls):
    client, database = polls
    payload, headers = submission(options=["First", "Force rollback"]), credentials()
    with psycopg.connect(database) as connection:
        connection.execute("ALTER TABLE options ADD CHECK (label <> 'Force rollback')")
    failed = client.post("/api/polls", json=payload, headers=headers)
    assert failed.status_code == 500
    assert failed.headers["cache-control"] == "no-store"
    assert counts(database) == [0, 0, 0]
    assert client.get(f"/api/polls/{payload['share_id']}").status_code == 404
    retry = client.post("/api/polls", json={**payload, "options": ["First", "Second"]}, headers=headers)
    assert retry.status_code == 201


def test_deleted_publish_receipt_precedes_payload_validation(polls):
    client, database = polls
    payload, headers = submission(), credentials()
    assert client.post("/api/polls", json=payload, headers=headers).status_code == 201
    with psycopg.connect(database) as connection:
        connection.execute("UPDATE publish_receipts SET request_digest = NULL")
        connection.execute("DELETE FROM polls")
    for attempt in (payload, {**payload, "question": ""}, {"question": "different"}):
        assert client.post("/api/polls", json=attempt, headers=headers).status_code == 410
    assert counts(database) == [0, 0, 1]


def test_votes_belong_to_their_poll_and_appear_in_its_ordered_snapshot(polls):
    client, database = polls
    first, second = submission(), submission()
    for payload in (first, second):
        assert client.post("/api/polls", json=payload, headers=credentials()).status_code == 201
    first_id, second_id = first["share_id"], second["share_id"]
    options = client.get(f"/api/polls/{first_id}").json()["options"]
    marker = "f" * 64
    vote = "INSERT INTO votes (poll_id, option_id, marker_digest) VALUES (%s, %s, %s)"
    with psycopg.connect(database) as connection:
        with pytest.raises(psycopg.errors.ForeignKeyViolation), connection.transaction():
            connection.execute(vote, (second_id, options[1]["id"], marker))
        connection.execute(vote, (first_id, options[1]["id"], marker))
        with pytest.raises(psycopg.errors.UniqueViolation), connection.transaction():
            connection.execute(vote, (first_id, options[0]["id"], marker))
        connection.execute("UPDATE polls SET revision = 2 WHERE id = %s", (first_id,))
    snapshot = client.get(f"/api/polls/{first_id}").json()
    assert snapshot["revision"] == 2
    assert snapshot["options"] == [options[0], {**options[1], "count": 1}]
    with psycopg.connect(database) as connection:
        connection.execute("DELETE FROM polls WHERE id = %s", (first_id,))
        assert connection.execute("SELECT count(*) FROM votes").fetchone() == (0,)


def test_cross_origin_publish_is_rejected(polls):
    client, database = polls
    response = client.post(
        "/api/polls", json=submission(),
        headers={**credentials(), "Origin": "https://other.test", "Sec-Fetch-Site": "cross-site"},
    )
    assert response.status_code == 403
    assert counts(database) == [0, 0, 0]


@pytest.mark.parametrize(("configured_origin", "browser_origin", "other_origins"), [
    (
        "https://poll.test:443", "https://poll.test",
        ("https://other.test", "http://poll.test", "https://poll.test:8443"),
    ),
    ("http://[::1]:80", "http://[::1]", ("http://[::1]:3000",)),
    ("http://localhost:3000", "http://localhost:3000", ("http://localhost", "http://localhost:3001")),
    ("https://POLL.test:443", "https://poll.test", ("https://poll.test:8443",)),
    ("http://localhost:03000", "http://localhost:3000", ("http://localhost:3001",)),
])
def test_publish_uses_browser_serialized_origin(
    monkeypatch, empty_database, configured_origin, browser_origin, other_origins,
):
    monkeypatch.setenv("APP_ENV", "test")
    monkeypatch.setenv("PUBLIC_ORIGIN", configured_origin)
    monkeypatch.setenv("DATABASE_URL", empty_database)
    monkeypatch.setenv("RELEASE_SHA", "a" * 40)
    command.upgrade(Config("alembic.ini"), "head")

    payload, headers = submission(), credentials()
    with TestClient(create_app(), base_url=browser_origin) as client:
        for other_origin in other_origins:
            response = client.post(
                "/api/polls", json=payload, headers={**headers, "Origin": other_origin},
            )
            assert response.status_code == 403
            assert response.json() == {"detail": "cross_origin"}

        response = client.post(
            "/api/polls", json=payload,
            headers={**headers, "Origin": browser_origin, "Sec-Fetch-Site": "same-origin"},
        )
        assert response.status_code == 201
        share_url = response.json()["share_url"]
        assert share_url == f"/p/{payload['share_id']}"
        public = client.get(f"/api/polls/{share_url.removeprefix('/p/')}")
        assert public.status_code == 200
        assert public.json()["question"] == "When?"
