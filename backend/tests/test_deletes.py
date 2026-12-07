import os
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from uuid import UUID, uuid4

import psycopg
import pytest
from fastapi.testclient import TestClient
from psycopg import sql
from test_ops import internal_url, restore, run
from test_polls import credentials, submission
from test_votes import api as api
from test_votes import post_vote

from app.main import create_app

TABLE_KEYS = {
    "polls": "id",
    "options": "id",
    "votes": "poll_id, marker_digest",
    "publish_receipts": "publish_key_digest",
    "delete_receipts": "poll_id",
}


def publish(client, *, saved=True):
    payload, headers = submission(), credentials(saved=saved)
    result = client.post("/api/polls", json=payload, headers=headers)
    assert result.status_code == 201
    return f"/api/polls/{payload['share_id']}", payload, headers


def delete_headers(publish_headers):
    headers = {"X-Delete-Key": uuid4().hex + uuid4().hex}
    if "X-Creator-Proof" in publish_headers:
        headers["X-Creator-Proof"] = publish_headers["X-Creator-Proof"]
    return headers


def vote(client, path):
    option = client.get(path).json()["options"][0]["id"]
    marker = {"X-Vote-Marker": uuid4().hex + uuid4().hex}
    assert post_vote(client, path, option, marker).status_code == 200
    return option, marker


@pytest.mark.parametrize("with_vote", [False, True])
def test_delete_erases_content_and_retires_the_publish_receipt(api, with_vote):
    client, database = api
    path, payload, publish_headers = publish(client)
    headers = delete_headers(publish_headers)
    if with_vote:
        vote(client, path)

    result = client.delete(path, headers=headers)
    assert result.status_code == 204
    assert result.content == b""
    assert result.headers["cache-control"] == "no-store"
    assert client.get(path).status_code == 404
    assert client.get(f"{path}/me", headers=headers).status_code == 404
    for replay in (payload, submission(question="Changed"), {"invalid": "ballot"}):
        assert client.post("/api/polls", headers=publish_headers, json=replay).status_code == 410
    assert client.post("/api/polls", headers=credentials(), json=payload).status_code == 409

    with psycopg.connect(database) as db:
        for table in ("polls", "options", "votes"):
            assert db.execute(sql.SQL("SELECT * FROM {}").format(sql.Identifier(table))).fetchall() == []
        assert db.execute("SELECT share_id, request_digest FROM publish_receipts").fetchall() == [
            (UUID(payload["share_id"]), None)
        ]
        receipt, = db.execute("SELECT * FROM delete_receipts").fetchall()
        assert len(receipt) == 2
        assert receipt[0] == UUID(payload["share_id"])
        assert len(bytes.fromhex(receipt[1])) == 32
        assert all(value not in str(receipt) for value in headers.values())


def test_delete_denies_other_browsers_and_polls_and_leaves_votes_intact(api):
    client, _ = api
    path, _, proof = publish(client)
    _, _, other_proof = publish(client)
    public_path, _, _ = publish(client, saved=False)
    vote(client, path)
    vote(client, public_path)
    original = client.get(path).json()
    public = client.get(public_path).json()

    for target, headers in (
        (path, delete_headers({})),
        (path, delete_headers(credentials())),
        (path, delete_headers(other_proof)),
        (path, {**delete_headers(proof), "Origin": "https://other.test"}),
        (public_path, delete_headers(proof)),
    ):
        result = client.delete(target, headers=headers)
        assert result.status_code == 403
        assert result.headers["cache-control"] == "no-store"
    assert client.get(path).json() == original
    assert client.get(public_path).json() == public


def test_concurrent_delete_and_matching_retry(api):
    client, _ = api
    path, _, proof = publish(client)
    headers = delete_headers(proof)
    start = Barrier(2, timeout=5)

    def delete():
        start.wait()
        return client.delete(path, headers=headers).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        assert list(pool.map(lambda _: delete(), range(2))) == [204, 204]
    assert client.delete(path, headers=headers).status_code == 204
    assert client.delete(path, headers=delete_headers(proof)).status_code == 404
    assert client.delete(path, headers={**headers, **credentials()}).status_code == 404
    assert client.delete(path, headers={"X-Delete-Key": headers["X-Delete-Key"]}).status_code == 404
    assert client.get(path).status_code == 404


def snapshot_rows(db):
    data = {}
    for table, keys in TABLE_KEYS.items():
        order_by = sql.SQL(", ").join(sql.Identifier(key) for key in keys.split(", "))
        data[table] = db.execute(
            sql.SQL("SELECT * FROM {} ORDER BY {}").format(sql.Identifier(table), order_by)
        ).fetchall()
    return data


def test_reconcile_a_dump_after_create_edit_vote_and_delete(api, tmp_path, new_database, monkeypatch):
    client, source = api
    live, live_payload, live_proof = publish(client)
    removed, removed_payload, removed_proof = publish(client)
    vote(client, removed)
    before = client.get(live).json()

    backup = run("bash", "ops/backup", env={
        **os.environ, "DATABASE_URL": internal_url(source), "BACKUP_DIR": str(tmp_path)
    })
    assert backup.returncode == 0, backup.stderr
    archive, = tmp_path.glob("*.dump")

    created, created_payload, created_proof = publish(client)
    edited = client.put(live, headers=live_proof, json={
        "question": "Edited after the dump?", "options": ["Early", "Earlier"],
        "base_revision": before["revision"],
    })
    assert edited.status_code == 200
    option, marker = vote(client, live)
    live_snapshot = client.get(live).json()
    created_snapshot = client.get(created).json()
    assert live_snapshot["revision"] == before["revision"] + 2
    assert sum(row["count"] for row in live_snapshot["options"]) == 1
    deletion = delete_headers(removed_proof)
    assert client.delete(removed, headers=deletion).status_code == 204

    # All writes to the disposable source have drained. Restore before reconciling data.
    target = new_database()
    assert restore(archive, target).returncode == 0
    with psycopg.connect(source) as stopped, psycopg.connect(target) as recovered:
        assert recovered.execute("SELECT question FROM polls WHERE id = %s", (live_payload["share_id"],)).fetchone() == (
            before["question"],
        )
        assert recovered.execute("SELECT count(*) FROM votes").fetchone() == (1,)
        assert recovered.execute("SELECT id FROM polls WHERE id = %s", (removed_payload["share_id"],)).fetchone()
        recovered.execute("TRUNCATE votes, options, polls, publish_receipts, delete_receipts")
        for table in TABLE_KEYS:
            name = sql.Identifier(table)
            with stopped.cursor().copy(sql.SQL("COPY {} TO STDOUT").format(name)) as export:
                with recovered.cursor().copy(sql.SQL("COPY {} FROM STDIN").format(name)) as load:
                    for block in export:
                        load.write(block)
        recovered.execute("SET CONSTRAINTS ALL IMMEDIATE")
        assert snapshot_rows(recovered) == snapshot_rows(stopped)

    monkeypatch.setenv("DATABASE_URL", target)
    with TestClient(create_app()) as candidate:
        assert candidate.get("/api/health").status_code == 200
        assert candidate.get(live).json() == live_snapshot
        assert candidate.get(created).json() == created_snapshot
        assert candidate.get(f"{live}/me", headers={**live_proof, **marker}).json() == {
            "can_manage": True, "option_id": option
        }
        assert candidate.get(f"{created}/me", headers=created_proof).json()["can_manage"]
        assert candidate.post("/api/polls", headers=created_proof, json=created_payload).status_code == 200
        assert candidate.get(removed).status_code == 404
        assert candidate.delete(removed, headers=deletion).status_code == 204
        assert candidate.post("/api/polls", headers=removed_proof, json=removed_payload).status_code == 410
