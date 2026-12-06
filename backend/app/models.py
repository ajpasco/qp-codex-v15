from sqlalchemy import String
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    pass


class SchemaCompatibility(Base):
    __tablename__ = "schema_compatibility"
    __table_args__ = {"schema": "public"}

    installed_revision: Mapped[str] = mapped_column(String(32), primary_key=True)
    compatible_revision: Mapped[str] = mapped_column(String(32), primary_key=True)
