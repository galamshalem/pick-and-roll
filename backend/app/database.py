"""The SQLite engine, sessions, and a column type for UTC times."""

import fcntl
import logging
import os
from collections.abc import Generator, Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from fastapi import Request
from sqlalchemy import Connection, DateTime, Engine, create_engine, event, update
from sqlalchemy.dialects.sqlite import insert
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker
from sqlalchemy.types import TypeDecorator

logger = logging.getLogger(__name__)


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


class DatabaseInUse(Exception):
    pass


@contextmanager
def use_database(path: Path, alone: bool = False) -> Iterator[None]:
    """Hold a lock on a file beside the database, so it can't be replaced while the app runs.

    Any number of programs can use the database together, but only one can have it `alone`. The
    system drops the lock when a program ends, however it ends. The file itself stays: deleting it
    would let two programs lock two different files.
    """
    path = path.resolve()
    path.parent.mkdir(parents=True, exist_ok=True)
    descriptor = os.open(f"{path}-lock", os.O_CREAT | os.O_RDWR, 0o600)
    try:
        try:
            fcntl.flock(descriptor, (fcntl.LOCK_EX if alone else fcntl.LOCK_SH) | fcntl.LOCK_NB)
        except BlockingIOError:
            what = "The app is running on" if alone else "A backup is being restored to"
            raise DatabaseInUse(f"{what} {path}.") from None
        except OSError as error:
            if alone:
                raise
            # Some network folders have no locks. The app itself works without.
            logger.warning(
                "Can't lock the database, so never restore while the app runs: %s", error
            )
        yield
    finally:
        os.close(descriptor)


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


# What the functions below add.
ADDED_COLUMNS = {("users", "email"), ("games", "revealed")}


def _add_email(connection: Connection) -> None:
    """Accounts made before email login keep everything, and get no address."""
    columns = {row[1] for row in connection.exec_driver_sql("PRAGMA table_info(users)")}
    if "email" not in columns:
        connection.exec_driver_sql("ALTER TABLE users ADD COLUMN email VARCHAR(254) COLLATE NOCASE")
        connection.exec_driver_sql("CREATE UNIQUE INDEX ix_users_email ON users (email)")


def _add_revealed(connection: Connection, now: datetime) -> None:
    """Games that have reached their tip-off stay closed. For one that is postponed by now, nobody
    remembers whether it had, so it can open again."""
    from app.models import Game
    from app.reveal import revealed_games

    columns = {row[1] for row in connection.exec_driver_sql("PRAGMA table_info(games)")}
    if "revealed" not in columns:
        connection.exec_driver_sql(
            "ALTER TABLE games ADD COLUMN revealed BOOLEAN DEFAULT 0 NOT NULL"
        )
        connection.execute(update(Game).where(revealed_games(now)).values(revealed=True))


def create_tables(engine: Engine, now: datetime | None = None) -> None:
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
        _add_revealed(connection, now or datetime.now(UTC))
        connection.execute(insert(Team).on_conflict_do_nothing(), rows)


def make_session_factory(engine: Engine) -> sessionmaker[Session]:
    return sessionmaker(bind=engine, expire_on_commit=False)


def lock_for_writing(db: Session) -> None:
    """Nobody else can write until we commit, so what we read and check still holds then."""
    connection = db.connection()
    # One that has already written holds the lock.
    if not connection.connection.dbapi_connection.in_transaction:
        connection.exec_driver_sql("BEGIN IMMEDIATE")


def get_db(request: Request) -> Generator[Session, None, None]:
    with request.app.state.session_factory() as db:
        yield db
