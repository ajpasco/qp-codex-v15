"""Retain minimal receipts for deleted poll retries."""

import sqlalchemy as sa
from alembic import op

revision = "0004_poll_deletion"
down_revision = "0003_poll_publication"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "delete_receipts",
        sa.Column("poll_id", sa.Uuid(), primary_key=True),
        sa.Column("retry_digest", sa.String(64), nullable=False),
        sa.ForeignKeyConstraint(
            ("poll_id",), ("publish_receipts.share_id",), name="fk_delete_receipts_share",
        ),
    )
    op.execute(
        "INSERT INTO public.schema_compatibility (installed_revision, compatible_revision) "
        "VALUES ('0004_poll_deletion', '0003_poll_publication')"
    )


def downgrade() -> None:
    op.execute(
        "DELETE FROM public.schema_compatibility WHERE installed_revision = '0004_poll_deletion'"
    )
    op.drop_table("delete_receipts")
