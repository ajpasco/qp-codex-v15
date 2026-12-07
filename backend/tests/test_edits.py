import secrets
from concurrent.futures import ThreadPoolExecutor
from threading import Event
from time import monotonic, sleep
from uuid import uuid4

import psycopg
import pytest
from sqlalchemy import event
from sqlalchemy.orm import Session
from test_votes import api as api
from test_votes import post_vote

ORIGINAL = {"question": "When?", "options": ["First", "Second", "Third", "Fourth"]}
EDITED = {"question": "Which time?", "options": ["Second", "First", "Later"]}


def publish(client, proof):
    poll_id = str(uuid4())
    headers = {"X-Publish-Key": secrets.token_hex(32), **proof}
    result = client.post("/api/polls", headers=headers, json={"share_id": poll_id, **ORIGINAL})
    assert result.status_code == 201
    return f"/api/polls/{poll_id}"


def creator():
    return {"X-Creator-Proof": secrets.token_hex(32)}


def voter():
    return {"X-Vote-Marker": secrets.token_hex(32)}


def test_edit_uses_shared_ballot_validation_and_returns_public_snapshot(api):
    client, _ = api
    proof = creator()
    path = publish(client, proof)
    original = client.get(path).json()
    for ballot, expected in [
        ({"question": "   ", "options": ["First", "first  "]},
         {"question": "required", "options.1": "duplicate"}),
        ({"question": "When?\n", "options": ["First", "A" * 81]},
         {"question": "single_line", "options.1": "too_long"}),
        ({"question": "A" * 201, "options": ["First"]},
         {"question": "too_long", "options": "option_count"}),
        ({"question": "When?", "options": ["First", "Second", "Third", "Fourth", "Fifth", "Sixth"]},
         {"options": "option_count"}),
    ]:
        result = client.put(path, headers=proof, json=ballot)
        assert result.status_code == 422
        assert result.json() == {"errors": expected}
        assert client.get(path).json() == original

    changed = client.put(path, headers=proof, json={"question": " Which time? ", "options": EDITED["options"]})
    assert changed.status_code == 200
    assert changed.headers["cache-control"] == "no-store"
    snapshot = changed.json()
    assert snapshot == client.get(path).json()
    assert set(snapshot) == {"revision", "question", "options"}
    assert snapshot["question"] == EDITED["question"]
    assert snapshot["revision"] == original["revision"] + 1
    assert [option["label"] for option in snapshot["options"]] == EDITED["options"]
    assert all(option["count"] == 0 for option in snapshot["options"])


def test_edit_denies_missing_invalid_and_foreign_proof(api):
    client, _ = api
    proof, foreign = creator(), creator()
    path = publish(client, proof)
    publish(client, foreign)
    no_proof_path = publish(client, {})
    for target, headers in [
        (path, {}), (path, foreign), (path, {"X-Creator-Proof": "invalid"}),
        (path, voter()), (no_proof_path, proof),
    ]:
        assert client.get(f"{target}/me", headers=headers).json() == {"can_manage": False, "option_id": None}
        denied = client.put(target, headers=headers, json=EDITED)
        assert denied.status_code == 403
        assert denied.headers["cache-control"] == "no-store"
        assert client.get(target).json()["question"] == ORIGINAL["question"]
    assert client.get(f"{path}/me", headers=proof).json() == {"can_manage": True, "option_id": None}
    assert client.put(path, headers={**proof, "Origin": "https://other.test"}, json=EDITED).status_code == 403


def waiting_on_poll_lock(connection):
    deadline = monotonic() + 5
    while monotonic() < deadline:
        found, = connection.execute("""
            SELECT EXISTS (
                SELECT FROM pg_stat_activity
                WHERE datname = current_database() AND wait_event_type = 'Lock'
                AND query LIKE '%FOR UPDATE%' AND query LIKE '%polls%'
            )
        """).fetchone()
        if found:
            return True
        sleep(0.02)
    return False


@pytest.mark.parametrize("first", ["vote", "edit_retired", "edit_unchanged"])
def test_vote_and_edit_serialize_on_the_poll(api, first):
    client, database = api
    proof = creator()
    path = publish(client, proof)
    original = client.get(path).json()
    first_id, second_id, renamed_id, removed_id = [option["id"] for option in original["options"]]
    locked, release = Event(), Event()

    def pause_before_commit(session):
        if not locked.is_set():
            locked.set()
            assert release.wait(10)

    def edit():
        return client.put(path, headers=proof, json=EDITED)

    def vote_for(option):
        return post_vote(client, path, option, voter())

    event.listen(Session, "before_commit", pause_before_commit)
    try:
        with ThreadPoolExecutor(max_workers=2) as workers:
            winner = workers.submit(vote_for, first_id) if first == "vote" else workers.submit(edit)
            try:
                assert locked.wait(5), "The first mutation did not reach commit"
                if first == "vote":
                    waiting = workers.submit(edit)
                else:
                    waiting = workers.submit(vote_for, renamed_id if first == "edit_retired" else second_id)
                with psycopg.connect(database, autocommit=True) as connection:
                    assert waiting_on_poll_lock(connection), "The second database session did not wait on the poll lock"
            finally:
                release.set()
            accepted = winner.result(timeout=5)
            following = waiting.result(timeout=5)
    finally:
        event.remove(Session, "before_commit", pause_before_commit)

    assert accepted.status_code == 200
    snapshot = client.get(path).json()
    assert snapshot["revision"] == original["revision"] + (2 if first == "edit_unchanged" else 1)
    if first == "vote":
        assert following.status_code == 409
        assert following.json() == {"detail": "editing_closed"}
        assert snapshot["question"] == ORIGINAL["question"]
        assert [(option["id"], option["count"]) for option in snapshot["options"]] == [
            (first_id, 1), (second_id, 0), (renamed_id, 0), (removed_id, 0),
        ]
    else:
        assert snapshot["question"] == EDITED["question"]
        assert [option["label"] for option in snapshot["options"]] == EDITED["options"]
        assert [option["id"] for option in snapshot["options"][:2]] == [second_id, first_id]
        assert snapshot["options"][2]["id"] not in {first_id, second_id, renamed_id, removed_id}
        if first == "edit_unchanged":
            assert following.status_code == 200
            assert following.json() == {"option_id": second_id}
            assert [option["count"] for option in snapshot["options"]] == [1, 0, 0]
            return
        assert following.status_code == 409
        assert following.json() == {"detail": "invalid_option", "snapshot": snapshot}
        assert snapshot == accepted.json()
        assert all(option["count"] == 0 for option in snapshot["options"])
        assert vote_for(removed_id).status_code == 409
        with psycopg.connect(database) as connection:
            assert connection.execute("SELECT count(*) FROM votes").fetchone() == (0,)
        assert vote_for(second_id).json() == {"option_id": second_id}
        assert client.get(path).json()["options"][0]["count"] == 1


def test_edit_can_retry_after_rollback_and_lost_acknowledgement(api):
    client, database = api
    proof = creator()
    path = publish(client, proof)
    original = client.get(path).json()
    with psycopg.connect(database) as connection:
        connection.execute("ALTER TABLE polls ADD CONSTRAINT force_edit_rollback CHECK (revision = 1)")
    assert client.put(path, headers=proof, json=EDITED).status_code == 500
    assert client.get(path).json() == original
    with psycopg.connect(database) as connection:
        connection.execute("ALTER TABLE polls DROP CONSTRAINT force_edit_rollback")
    saved = client.put(path, headers=proof, json=EDITED)
    assert saved.status_code == 200
    retry = client.put(path, headers=proof, json=EDITED)
    assert retry.status_code == 200
    assert retry.json() == saved.json() == client.get(path).json()


def test_retry_of_an_unconfirmed_edit_cannot_replace_a_newer_ballot(api):
    client, _ = api
    proof = creator()
    path = publish(client, proof)
    original = client.get(path).json()
    first_request = {**EDITED, "base_revision": original["revision"]}

    first = client.put(path, headers=proof, json=first_request)
    assert first.status_code == 200
    assert first.json()["revision"] == original["revision"] + 1
    replay = client.put(path, headers=proof, json=first_request)
    assert replay.status_code == 200
    assert replay.json() == first.json()

    newer = client.put(path, headers=proof, json={
        "question": "When should we meet?", "options": ["Second", "First", "Tomorrow"],
        "base_revision": first.json()["revision"],
    })
    assert newer.status_code == 200
    assert newer.json()["revision"] == first.json()["revision"] + 1

    replay = client.put(path, headers=proof, json=first_request)
    assert replay.status_code == 409
    assert replay.json() == {"detail": "edit_conflict"}
    assert replay.headers["etag"] == f'"{newer.json()["revision"]}"'
    assert client.get(path).json() == newer.json()

    option_id = newer.json()["options"][0]["id"]
    assert post_vote(client, path, option_id, voter()).status_code == 200
    closed = client.put(path, headers=proof, json=first_request)
    assert closed.status_code == 409
    assert closed.json() == {"detail": "editing_closed"}


@pytest.mark.parametrize("revision", [{}, {"base_revision": None}, {"base_revision": True}])
def test_changed_edits_after_revision_one_require_a_valid_base_revision(api, revision):
    client, _ = api
    proof = creator()
    path = publish(client, proof)
    original = client.get(path).json()
    newer = client.put(path, headers=proof, json={**EDITED, "base_revision": original["revision"]})
    assert newer.status_code == 200

    rejected = client.put(path, headers=proof, json={**ORIGINAL, **revision})
    assert rejected.status_code == 422
    assert client.get(path).json() == newer.json()


def test_a_revisionless_edit_can_replay_the_current_ballot(api):
    client, _ = api
    proof = creator()
    path = publish(client, proof)
    original = client.get(path).json()
    saved = client.put(path, headers=proof, json={**EDITED, "base_revision": original["revision"]})
    assert saved.status_code == 200
    assert saved.json()["revision"] == original["revision"] + 1

    replay = client.put(path, headers=proof, json=EDITED)
    assert replay.status_code == 200
    assert replay.json() == saved.json() == client.get(path).json()
