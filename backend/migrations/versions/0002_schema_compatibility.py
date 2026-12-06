"""Record which API packages can run against an installed schema."""

import sqlalchemy as sa
from alembic import op

revision = "0002_schema_compatibility"
down_revision = "0001_baseline"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "schema_compatibility",
        sa.Column("installed_revision", sa.String(32), primary_key=True),
        sa.Column("compatible_revision", sa.String(32), primary_key=True),
        schema="public",
    )


def downgrade() -> None:
    op.drop_table("schema_compatibility", schema="public")
