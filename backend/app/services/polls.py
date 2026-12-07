import hashlib
import json
from hmac import compare_digest
from uuid import UUID

from sqlalchemy import and_, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.models import DeleteReceipt, Option, Poll, PublishReceipt, Vote
from app.schemas import (
    EditRequest,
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
    def __init__(self, ballot: PollSnapshot):
        self.ballot = ballot


class CreatorProofRequired(Exception):
    pass


class InvalidDeleteKey(Exception):
    pass


class EditingClosed(Exception):
    pass


class EditRevisionRequired(Exception):
    pass


class EditConflict(Exception):
    def __init__(self, revision: int):
        self.revision = revision


def digest(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def has_creator_proof(proof: str | None, stored_digest: str | None) -> bool:
    return proof is not None and stored_digest is not None and compare_digest(digest(proof), stored_digest)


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
        can_manage=has_creator_proof(creator_proof, proof_digest),
    )


def lock_poll(session: Session, poll_id: UUID) -> Poll:
    poll = session.scalar(select(Poll).where(Poll.id == poll_id).with_for_update())
    if poll is None:
        raise PollUnavailable
    return poll


def current_ballot(session: Session, poll_id: UUID) -> PollSnapshot:
    result = snapshot(session, poll_id)
    if result is None:
        raise PollUnavailable
    return result


def delete(session: Session, poll_id: UUID, proof: str | None, key: str | None) -> None:
    # Bind the retry to both credentials without retaining separate digests.
    retry_digest = digest(f"{proof}:{key}") if proof is not None and key is not None else None
    with session.begin():
        try:
            poll = lock_poll(session, poll_id)
        except PollUnavailable:
            receipt = session.get(DeleteReceipt, poll_id)
            if receipt is not None and retry_digest is not None:
                if compare_digest(receipt.retry_digest, retry_digest):
                    return
            raise

        if not has_creator_proof(proof, poll.creator_proof_digest):
            raise CreatorProofRequired
        if retry_digest is None:
            raise InvalidDeleteKey

        publication = session.scalars(
            select(PublishReceipt).where(PublishReceipt.share_id == poll_id)
        ).one()
        publication.request_digest = None
        session.add(DeleteReceipt(poll_id=poll_id, retry_digest=retry_digest))
        session.delete(poll)


def edit(session: Session, poll_id: UUID, payload: object, proof: str) -> PollSnapshot:
    with session.begin():
        poll = lock_poll(session, poll_id)
        if not has_creator_proof(proof, poll.creator_proof_digest):
            raise CreatorProofRequired
        if session.scalar(select(Vote.option_id).where(Vote.poll_id == poll_id).limit(1)) is not None:
            raise EditingClosed

        ballot = EditRequest.model_validate(payload)
        existing = session.scalars(
            select(Option).where(Option.poll_id == poll_id).order_by(Option.position)
        ).all()
        if ballot.question != poll.question or ballot.options != [option.label for option in existing]:
            # Omitting the revision permits a change only to the initial ballot.
            if ballot.base_revision != poll.revision:
                if "base_revision" not in ballot.model_fields_set:
                    raise EditRevisionRequired
                raise EditConflict(poll.revision)
            by_label = {option.label: option for option in existing}
            for position, label in enumerate(ballot.options):
                retained = by_label.pop(label, None)
                if retained is None:
                    session.add(Option(poll_id=poll_id, position=position, label=label))
                else:
                    retained.position = position
            for retired in by_label.values():
                session.delete(retired)
            poll.question = ballot.question
            poll.revision += 1
            session.flush()
        result = current_ballot(session, poll_id)
    return result


def vote(session: Session, poll_id: UUID, option_id: UUID, marker: str) -> VoteResponse:
    marker_digest = digest(marker)
    with session.begin():
        poll = lock_poll(session, poll_id)
        recorded = session.get(Vote, (poll_id, marker_digest))
        if recorded is not None:
            option_id = recorded.option_id
        else:
            valid_option = session.scalar(
                select(Option.id).where(Option.poll_id == poll_id, Option.id == option_id)
            )
            if valid_option is None:
                raise InvalidOption(current_ballot(session, poll_id))
            session.add(Vote(poll_id=poll_id, marker_digest=marker_digest, option_id=option_id))
            poll.revision += 1
    return VoteResponse(option_id=option_id)
