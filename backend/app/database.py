"""The SQLite engine, sessions, and a column type for UTC times."""

import fcntl
import logging
import os
from collections.abc import AsyncGenerator, AsyncIterator, Iterator
from contextlib import asynccontextmanager, contextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import Annotated, Any

from anyio import CancelScope
from fastapi import Depends, Request
from fastapi.concurrency import run_in_threadpool
from sqlalchemy import Connection, DateTime, Engine, create_engine, event, update
from sqlalchemy.dialects.sqlite import insert
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker
from sqlalchemy.types import TypeDecorator

from app.limits import WaitingLine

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
    # Nobody waits for a connection, because that would hold a thread. The waiting line of the
    # requests keeps their number low (see Place), and the background threads are few.
    engine = create_engine(
        f"sqlite:///{path}", connect_args={"timeout": 10}, hide_parameters=True, max_overflow=-1
    )

    @event.listens_for(engine, "connect")
    def configure(connection: Any, _record: Any) -> None:
        cursor = connection.cursor()
        cursor.execute("PRAGMA foreign_keys = ON")
        # Readers keep working while the refresh thread writes.
        cursor.execute("PRAGMA journal_mode = WAL")
        cursor.close()

    return engine


# What the functions below add.
ADDED_COLUMNS = {
    ("users", "email"),
    ("games", "revealed"),
    ("injuries", "game_time_decision"),
    ("game_details", "benched"),
}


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


def _add_game_time_decision(connection: Connection) -> None:
    """The next injury import, within 15 minutes, fills it in."""
    columns = {row[1] for row in connection.exec_driver_sql("PRAGMA table_info(injuries)")}
    if "game_time_decision" not in columns:
        connection.exec_driver_sql(
            "ALTER TABLE injuries ADD COLUMN game_time_decision BOOLEAN DEFAULT 0 NOT NULL"
        )


def _add_benched(connection: Connection) -> None:
    """DetailsRefresher reads the games again and fills it in."""
    columns = {row[1] for row in connection.exec_driver_sql("PRAGMA table_info(game_details)")}
    if "benched" not in columns:
        connection.exec_driver_sql("ALTER TABLE game_details ADD COLUMN benched JSON")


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
        _add_game_time_decision(connection)
        _add_benched(connection)
        connection.execute(insert(Team).on_conflict_do_nothing(), rows)


def make_session_factory(engine: Engine) -> sessionmaker[Session]:
    return sessionmaker(bind=engine, expire_on_commit=False)


def lock_for_writing(db: Session) -> None:
    """Nobody else can write until we commit, so what we read and check still holds then."""
    connection = db.connection()
    # One that has already written holds the lock.
    if not connection.connection.dbapi_connection.in_transaction:
        connection.exec_driver_sql("BEGIN IMMEDIATE")


class Place:
    """A request's place among those that may use the database.

    A request keeps its connection between its steps, and each step needs a thread. If more requests
    could start than there are threads, those that wait for a connection could take all threads, and
    those that have one could never finish.
    """

    def __init__(self, line: WaitingLine) -> None:
        self._line = line
        self._held = False

    async def take(self) -> None:
        await self._line.enter()
        self._held = True

    def give_back(self) -> None:
        if self._held:
            self._held = False
            self._line.leave()


async def _close(db: Session) -> None:
    with CancelScope(shield=True):  # also when the request is cancelled
        await run_in_threadpool(db.close)


async def get_db(request: Request) -> AsyncGenerator[Session, None]:
    place = Place(request.app.state.database_line)
    await place.take()
    try:
        db = request.app.state.session_factory(info={"place": place})
        try:
            yield db
        finally:
            await _close(db)
    finally:
        place.give_back()


# "function": closed before the answer is sent, so a slow reader holds no place. What was saved is
# saved by then, and nothing after it can turn the answer into a "too busy".
Db = Annotated[Session, Depends(get_db, scope="function")]


@asynccontextmanager
async def without_database(db: Session) -> AsyncIterator[None]:
    """Wait for something slow, while others use our place and connection. After it we wait for a
    place again, and that can fail, so save nothing before. What was read stays readable."""
    place: Place = db.info["place"]
    await _close(db)
    place.give_back()
    yield
    await place.take()  # not after an error: then the request is over
