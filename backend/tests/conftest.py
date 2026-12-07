import os
from collections.abc import Callable, Iterator
from urllib.parse import urlsplit, urlunsplit
from uuid import uuid4

import psycopg
import pytest
from psycopg import sql


@pytest.fixture
def new_database() -> Iterator[Callable[[], str]]:
    source = os.environ["DATABASE_URL"]
    databases: list[str] = []
    with psycopg.connect(source, autocommit=True) as admin:
        def create() -> str:
            name = f"test_{uuid4().hex}"
            admin.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(name)))
            databases.append(name)
            return urlunsplit(urlsplit(source)._replace(path=f"/{name}"))

        try:
            yield create
        finally:
            for name in databases:
                admin.execute(
                    sql.SQL("DROP DATABASE {} WITH (FORCE)").format(sql.Identifier(name))
                )


@pytest.fixture
def empty_database(new_database) -> str:
    return new_database()
