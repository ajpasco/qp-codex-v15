import hashlib
import secrets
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
def api(monkeypatch, empty_database):
    monkeypatch.setenv("APP_ENV", "test")
    monkeypatch.setenv("PUBLIC_ORIGIN", "https://poll.test")
    monkeypatch.setenv("DATABASE_URL", empty_database)
    monkeypatch.setenv("RELEASE_SHA", "a" * 40)
    command.upgrade(Config("alembic.ini"), "head")
    with TestClient(create_app()) as client:
        yield client, empty_database


def publish(client, proof=None):
    poll_id = uuid4()
    headers = {"X-Publish-Key": secrets.token_hex(32)}
    if proof:
        headers["X-Creator-Proof"] = proof
    response = client.post("/api/polls", headers=headers, json={
        "share_id": str(poll_id), "question": "When?", "options": ["First", "Second"],
    })
    assert response.status_code == 201
    path = f"/api/polls/{poll_id}"
    return path, [option["id"] for option in client.get(path).json()["options"]]


def post_vote(client, path, option, headers):
    return client.post(f"{path}/votes", json={"option_id": option}, headers=headers)


def test_vote_validation_does_not_write(api):
    client, database = api
    path, options = publish(client)
    _, foreign_options = publish(client)
    marker = {"X-Vote-Marker": secrets.token_hex(32)}
    invalid = [
        (options[0], {}, 422),
        (options[0], {"X-Vote-Marker": "invalid"}, 422),
        (options[0], {"X-Creator-Proof": secrets.token_hex(32)}, 422),
        (options[0], {**marker, "Origin": "https://other.test", "Sec-Fetch-Site": "cross-site"}, 403),
        (foreign_options[0], marker, 409),
        ("invalid-option", marker, 422),
    ]
    for option, headers, status in invalid:
        response = post_vote(client, path, option, headers)
        assert response.status_code == status
        assert response.headers["cache-control"] == "no-store"
    with psycopg.connect(database) as connection:
        assert connection.execute("SELECT count(*) FROM votes").fetchone() == (0,)
    assert client.get(path).json()["revision"] == 1


def test_personal_choice_and_creator_access_are_private_and_independent(api, capsys):
    client, _ = api
    proof = secrets.token_hex(32)
    path, options = publish(client, proof)
    first = {"X-Vote-Marker": secrets.token_hex(32)}
    second = {"X-Vote-Marker": secrets.token_hex(32)}

    def personal(headers, option, can_manage=False):
        result = client.get(f"{path}/me", headers=headers)
        assert result.status_code == 200
        assert result.headers["cache-control"] == "no-store"
        assert result.json() == {"option_id": option, "can_manage": can_manage}

    personal(first, None)
    personal({"X-Creator-Proof": proof}, None, True)
    first_vote = post_vote(client, path, options[0], first)
    assert first_vote.status_code == 200
    assert first_vote.headers["cache-control"] == "no-store"
    assert first_vote.json() == {"option_id": options[0]}
    personal(first, options[0])
    personal({**first, "X-Creator-Proof": proof}, options[0], True)
    personal({**first, "X-Creator-Proof": "invalid"}, options[0])
    personal({**second, "X-Creator-Proof": proof}, None, True)
    assert post_vote(client, path, options[1], second).status_code == 200
    personal(second, options[1])
    personal({}, None)

    public = client.get(path, headers={**first, "X-Creator-Proof": proof})
    assert public.json() == {
        "question": "When?", "revision": 3,
        "options": [
            {"id": options[0], "label": "First", "count": 1},
            {"id": options[1], "label": "Second", "count": 1},
        ],
    }
    logs = capsys.readouterr().out
    for private in (proof, *first.values(), *second.values()):
        assert private not in public.text + logs


def test_simultaneous_votes_and_replay_return_one_committed_choice(api):
    client, database = api
    path, options = publish(client)
    _, other_options = publish(client)
    marker = secrets.token_hex(32)
    headers = {"X-Vote-Marker": marker}
    ready = Barrier(2, timeout=5)

    def vote(option):
        ready.wait()
        return post_vote(client, path, option, headers)

    with ThreadPoolExecutor(max_workers=2) as workers:
        responses = list(workers.map(vote, options))
    assert [response.status_code for response in responses] == [200, 200]
    winner = responses[0].json()["option_id"]
    assert winner in options
    assert responses[1].json() == {"option_id": winner}
    snapshot = client.get(path).json()
    assert snapshot["revision"] == 2
    assert [option["count"] for option in snapshot["options"]] == [
        int(option == winner) for option in options
    ]
    replay = post_vote(client, path, other_options[0], headers)
    assert replay.status_code == 200
    assert replay.json() == {"option_id": winner}
    assert client.get(path).json() == snapshot
    with psycopg.connect(database) as connection:
        assert connection.execute("SELECT option_id::text, marker_digest FROM votes").fetchall() == [
            (winner, hashlib.sha256(marker.encode()).hexdigest()),
        ]


def test_a_failed_vote_rolls_back_the_revision_and_can_be_retried(api):
    client, database = api
    path, options = publish(client)
    headers = {"X-Vote-Marker": secrets.token_hex(32)}
    with psycopg.connect(database) as connection:
        connection.execute("ALTER TABLE polls ADD CONSTRAINT force_vote_rollback CHECK (revision = 1)")
    failure = post_vote(client, path, options[0], headers)
    assert failure.status_code == 500
    assert client.get(path).json()["revision"] == 1
    with psycopg.connect(database) as connection:
        assert connection.execute("SELECT count(*) FROM votes").fetchone() == (0,)
        connection.execute("ALTER TABLE polls DROP CONSTRAINT force_vote_rollback")
    assert post_vote(client, path, options[0], headers).json() == {"option_id": options[0]}
    assert client.get(path).json()["revision"] == 2
