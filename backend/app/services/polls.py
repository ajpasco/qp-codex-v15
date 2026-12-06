import hashlib
import json
from uuid import UUID

from sqlalchemy import and_, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.models import Option, Poll, PublishReceipt, Vote
from app.schemas import OptionSnapshot, PollSnapshot, PublishRequest


class PublishConflict(Exception):
    pass


class PublishGone(Exception):
    pass


def digest(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def ballot_digest(payload: object, proof_digest: str | None) -> str:
    # Sort JSON object keys while preserving supplied ballot text and option order.
    return digest(json.dumps((payload, proof_digest), sort_keys=True, separators=(",", ":")))


def replay(
    receipt: PublishReceipt, payload: object, proof_digest: str | None,
) -> tuple[UUID, bool]:
    if receipt.request_digest is None:
        raise PublishGone
    if receipt.request_digest != ballot_digest(payload, proof_digest):
        raise PublishConflict
    return receipt.share_id, False


def publish(
    session: Session, payload: object, publish_key: str, creator_proof: str | None,
) -> tuple[UUID, bool]:
    key_digest = digest(publish_key)
    proof_digest = digest(creator_proof) if creator_proof is not None else None
    with session.begin():
        existing = session.get(PublishReceipt, key_digest)
        if existing is not None:
            return replay(existing, payload, proof_digest)

        ballot = PublishRequest.model_validate(payload)
        request_digest = ballot_digest(payload, proof_digest)
        claim = (
            insert(PublishReceipt)
            .values(publish_key_digest=key_digest, share_id=ballot.share_id, request_digest=request_digest)
            .on_conflict_do_nothing()
            .returning(PublishReceipt.share_id)
        )
        if session.scalar(claim) is None:
            # PostgreSQL waits for a conflicting insert. This next statement can see its commit.
            existing = session.get(PublishReceipt, key_digest)
            if existing is None:
                raise PublishConflict
            return replay(existing, payload, proof_digest)

        session.add(Poll(id=ballot.share_id, question=ballot.question, creator_proof_digest=proof_digest))
        session.flush()
        session.add_all(
            Option(poll_id=ballot.share_id, position=position, label=label)
            for position, label in enumerate(ballot.options)
        )
    return ballot.share_id, True


def snapshot(session: Session, poll_id: UUID) -> PollSnapshot | None:
    statement = (
        select(Poll.question, Poll.revision, Option.id, Option.label, func.count(Vote.option_id))
        .select_from(Poll)
        .join(Option, Option.poll_id == Poll.id)
        .outerjoin(Vote, and_(Vote.poll_id == Poll.id, Vote.option_id == Option.id))
        .where(Poll.id == poll_id)
        .group_by(Poll.id, Option.id)
        .order_by(Option.position)
    )
    rows = session.execute(statement).all()
    if not rows:
        return None
    return PollSnapshot(
        question=rows[0][0], revision=rows[0][1],
        options=[OptionSnapshot(id=option_id, label=label, count=count)
                 for _, _, option_id, label, count in rows],
    )
