"""The SQLite engine, sessions, and a column type for UTC times."""

from collections.abc import Generator
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from fastapi import Request
from sqlalchemy import Connection, DateTime, Engine, create_engine, event
from sqlalchemy.dialects.sqlite import insert
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker
from sqlalchemy.types import TypeDecorator


class Base(DeclarativeBase):
    pass


class UtcDateTime(TypeDecorator[datetime]):
    """SQLite has no time zones: store UTC, and always give back an aware UTC time."""

    impl = DateTime
    cache_ok = True

    def process_bind_param(self, value: datetime | None, dialect: Any) -> datetime | None:
        if value is None:
            return None
        if value.tzinfo is None:
            raise ValueError("Times must have a time zone")
        return value.astimezone(UTC).replace(tzinfo=None)

    def process_result_value(self, value: datetime | None, dialect: Any) -> datetime | None:
        return None if value is None else value.replace(tzinfo=UTC)


def make_engine(path: Path) -> Engine:
    # Database errors are logged, and their parameters can hold an email address.
    engine = create_engine(f"sqlite:///{path}", connect_args={"timeout": 10}, hide_parameters=True)

    @event.listens_for(engine, "connect")
    def configure(connection: Any, _record: Any) -> None:
        cursor = connection.cursor()
        cursor.execute("PRAGMA foreign_keys = ON")
        # Readers keep working while the refresh thread writes.
        cursor.execute("PRAGMA journal_mode = WAL")
        cursor.close()

    return engine


def _add_email(connection: Connection) -> None:
    """Accounts made before email login keep everything, and get no address."""
    columns = {row[1] for row in connection.exec_driver_sql("PRAGMA table_info(users)")}
    if "email" not in columns:
        connection.exec_driver_sql("ALTER TABLE users ADD COLUMN email VARCHAR(254) COLLATE NOCASE")
        connection.exec_driver_sql("CREATE UNIQUE INDEX ix_users_email ON users (email)")


def create_tables(engine: Engine) -> None:
    """Add the tables and columns an older database doesn't have yet, and the 30 teams."""
    from app.models import Team  # also registers the tables
    from app.nba import TEAMS

    if engine.url.database:
        Path(engine.url.database).parent.mkdir(parents=True, exist_ok=True)
    rows = [{"id": id_, "abbreviation": short, "name": name} for id_, short, name in TEAMS]
    with engine.begin() as connection:
        # All or nothing, and if two processes start together the second one waits.
        connection.exec_driver_sql("BEGIN IMMEDIATE")
        Base.metadata.create_all(connection)
        _add_email(connection)
        connection.execute(insert(Team).on_conflict_do_nothing(), rows)


def make_session_factory(engine: Engine) -> sessionmaker[Session]:
    return sessionmaker(bind=engine, expire_on_commit=False)


def get_db(request: Request) -> Generator[Session, None, None]:
    with request.app.state.session_factory() as db:
        yield db
