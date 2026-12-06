import hashlib
import json
from hmac import compare_digest
from uuid import UUID

from sqlalchemy import and_, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.models import Option, Poll, PublishReceipt, Vote
from app.schemas import (
    OptionSnapshot,
    PersonalPoll,
    PollSnapshot,
    PublishRequest,
    VoteResponse,
)


class PublishConflict(Exception):
    pass


class PublishGone(Exception):
    pass


class PollUnavailable(Exception):
    pass


class InvalidOption(Exception):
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


def personal_poll(
    session: Session, poll_id: UUID, marker: str | None, creator_proof: str | None,
) -> PersonalPoll:
    marker_digest = digest(marker) if marker is not None else None
    statement = (
        select(Poll.creator_proof_digest, Vote.option_id)
        .outerjoin(Vote, and_(Vote.poll_id == Poll.id, Vote.marker_digest == marker_digest))
        .where(Poll.id == poll_id)
    )
    result = session.execute(statement).one_or_none()
    if result is None:
        raise PollUnavailable
    proof_digest, option_id = result
    return PersonalPoll(
        option_id=option_id,
        can_manage=creator_proof is not None and proof_digest is not None
        and compare_digest(digest(creator_proof), proof_digest),
    )


def vote(session: Session, poll_id: UUID, option_id: UUID, marker: str) -> VoteResponse:
    marker_digest = digest(marker)
    with session.begin():
        poll = session.scalar(select(Poll).where(Poll.id == poll_id).with_for_update())
        if poll is None:
            raise PollUnavailable
        recorded = session.get(Vote, (poll_id, marker_digest))
        if recorded is not None:
            option_id = recorded.option_id
        else:
            valid_option = session.scalar(
                select(Option.id).where(Option.poll_id == poll_id, Option.id == option_id)
            )
            if valid_option is None:
                raise InvalidOption
            session.add(Vote(poll_id=poll_id, marker_digest=marker_digest, option_id=option_id))
            poll.revision += 1
    return VoteResponse(option_id=option_id)
