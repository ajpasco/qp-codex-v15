from uuid import UUID, uuid4

from sqlalchemy import (
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    String,
    UniqueConstraint,
    text,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    pass


class SchemaCompatibility(Base):
    __tablename__ = "schema_compatibility"
    __table_args__ = {"schema": "public"}

    installed_revision: Mapped[str] = mapped_column(String(32), primary_key=True)
    compatible_revision: Mapped[str] = mapped_column(String(32), primary_key=True)


class Poll(Base):
    __tablename__ = "polls"

    id: Mapped[UUID] = mapped_column(primary_key=True)
    question: Mapped[str] = mapped_column(String(200))
    creator_proof_digest: Mapped[str | None] = mapped_column(String(64))
    revision: Mapped[int] = mapped_column(server_default=text("1"))


class Option(Base):
    __tablename__ = "options"
    __table_args__ = (
        UniqueConstraint("poll_id", "id", name="uq_options_poll_id_id"),
        UniqueConstraint(
            "poll_id", "position", name="uq_options_poll_id_position",
            deferrable=True, initially="DEFERRED",
        ),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    poll_id: Mapped[UUID] = mapped_column(
        ForeignKey("polls.id", name="fk_options_poll", ondelete="CASCADE")
    )
    position: Mapped[int]
    label: Mapped[str] = mapped_column(String(80))


class Vote(Base):
    __tablename__ = "votes"
    __table_args__ = (
        ForeignKeyConstraint(
            ("poll_id", "option_id"), ("options.poll_id", "options.id"),
            name="fk_votes_poll_option", ondelete="CASCADE",
        ),
        Index("ix_votes_poll_option", "poll_id", "option_id"),
    )

    poll_id: Mapped[UUID] = mapped_column(primary_key=True)
    marker_digest: Mapped[str] = mapped_column(String(64), primary_key=True)
    option_id: Mapped[UUID]


class PublishReceipt(Base):
    __tablename__ = "publish_receipts"
    __table_args__ = (UniqueConstraint("share_id", name="uq_publish_receipts_share_id"),)

    publish_key_digest: Mapped[str] = mapped_column(String(64), primary_key=True)
    share_id: Mapped[UUID]
    request_digest: Mapped[str | None] = mapped_column(String(64))


class DeleteReceipt(Base):
    __tablename__ = "delete_receipts"

    poll_id: Mapped[UUID] = mapped_column(
        ForeignKey("publish_receipts.share_id", name="fk_delete_receipts_share"),
        primary_key=True,
    )
    retry_digest: Mapped[str] = mapped_column(String(64))
