from alembic import context
from pydantic import ValidationError

from app.db import database_engine
from app.models import Base
from app.settings import DatabaseSettings, settings_error


def include_name(name, type_, parent_names):
    # PostgreSQL reflects the default public schema as None. Alembic already
    # owns the version table, so exclude it from application schema comparisons.
    return not (
        type_ == "table"
        and name == "alembic_version"
        and parent_names.get("schema_name") in {None, "public"}
    )


try:
    settings = DatabaseSettings()
except ValidationError as exc:
    raise SystemExit(settings_error(exc)) from None

if context.is_offline_mode():
    context.configure(
        dialect_name="postgresql",
        target_metadata=Base.metadata,
        literal_binds=True,
        version_table_schema="public",
    )
    with context.begin_transaction():
        context.run_migrations()
else:
    engine = database_engine(settings)
    try:
        with engine.connect() as connection:
            context.configure(
                connection=connection,
                target_metadata=Base.metadata,
                include_name=include_name,
                version_table_schema="public",
            )
            with context.begin_transaction():
                context.run_migrations()
    finally:
        engine.dispose()
