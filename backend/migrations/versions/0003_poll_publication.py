"""Store published polls, ordered options, anonymous votes and publish receipts."""

import sqlalchemy as sa
from alembic import op

revision = "0003_poll_publication"
down_revision = "0002_schema_compatibility"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "polls",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("question", sa.String(200), nullable=False),
        sa.Column("creator_proof_digest", sa.String(64), nullable=True),
        sa.Column("revision", sa.Integer(), nullable=False, server_default=sa.text("1")),
    )
    op.create_table(
        "options",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("poll_id", sa.Uuid(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("label", sa.String(80), nullable=False),
        sa.ForeignKeyConstraint(("poll_id",), ("polls.id",), name="fk_options_poll", ondelete="CASCADE"),
        sa.UniqueConstraint("poll_id", "id", name="uq_options_poll_id_id"),
        sa.UniqueConstraint(
            "poll_id", "position", name="uq_options_poll_id_position",
            deferrable=True, initially="DEFERRED",
        ),
    )
    op.create_table(
        "votes",
        sa.Column("poll_id", sa.Uuid(), primary_key=True),
        sa.Column("marker_digest", sa.String(64), primary_key=True),
        sa.Column("option_id", sa.Uuid(), nullable=False),
        sa.ForeignKeyConstraint(
            ("poll_id", "option_id"), ("options.poll_id", "options.id"),
            name="fk_votes_poll_option", ondelete="CASCADE",
        ),
    )
    op.create_index("ix_votes_poll_option", "votes", ("poll_id", "option_id"))
    op.create_table(
        "publish_receipts",
        sa.Column("publish_key_digest", sa.String(64), primary_key=True),
        sa.Column("share_id", sa.Uuid(), nullable=False),
        sa.Column("request_digest", sa.String(64), nullable=True),
        sa.UniqueConstraint("share_id", name="uq_publish_receipts_share_id"),
    )
    # The preceding API only checks readiness and can run against the added tables.
    op.execute(
        "INSERT INTO public.schema_compatibility (installed_revision, compatible_revision) "
        "VALUES ('0003_poll_publication', '0002_schema_compatibility')"
    )


def downgrade() -> None:
    op.execute(
        "DELETE FROM public.schema_compatibility WHERE installed_revision = '0003_poll_publication'"
    )
    op.drop_table("publish_receipts")
    op.drop_table("votes")
    op.drop_table("options")
    op.drop_table("polls")
