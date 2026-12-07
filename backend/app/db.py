from collections.abc import Iterator

from fastapi import Request
from sqlalchemy import create_engine
from sqlalchemy.engine import Engine, make_url
from sqlalchemy.orm import Session

from app.settings import DatabaseSettings


def database_engine(settings: DatabaseSettings) -> Engine:
    url = make_url(settings.database_url.get_secret_value()).set(drivername="postgresql+psycopg")
    return create_engine(
        url,
        hide_parameters=True,
        pool_timeout=1,
        connect_args={
            "connect_timeout": 2,
            "keepalives": 1,
            "keepalives_idle": 2,
            "keepalives_interval": 1,
            "keepalives_count": 2,
            "tcp_user_timeout": 2500,
        },
    )


def open_session(request: Request) -> Session:
    return Session(request.app.state.engine)


def request_session(request: Request) -> Iterator[Session]:
    with open_session(request) as session:
        yield session
