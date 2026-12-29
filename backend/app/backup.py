"""Backups of the database: one complete, checked file for each. The rules are in docs/spiral.md,
step 4.9.

    python -m app.backup           # make one now, and print where it is
    python -m app.backup --list    # what there is
"""

import argparse
import fcntl
import logging
import os
import re
import sqlite3
import sys
from collections.abc import Iterator, Sequence
from contextlib import closing, contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path

import app.models  # noqa: F401, registers the tables
from app.clock import SystemClock
from app.config import load_settings
from app.database import ADDED_COLUMNS, Base, DatabaseInUse, use_database
from app.espn.saving import SAMPLE_KEY

logger = logging.getLogger(__name__)

KEEP = 14
MADE_AT = "backup_made_at"  # in the table `meta` of a backup, for when the file gets another name
BEFORE_RESTORE = "-before-restore"
AS_IT_WAS = "-as-it-was-before-restore"
SIDE_FILES = ("-wal", "-shm", "-journal")
TIME_FORMAT = "%Y%m%dT%H%M%SZ"
# Every version of the app has these.
FIRST_TABLES = {"users", "login_sessions", "teams", "games", "picks"}


class BackupError(Exception):
    """The message is for the person at the keyboard."""


@dataclass(frozen=True)
class Contents:
    accounts: int
    picks: int
    is_sample: bool
    made_at: datetime | None


@dataclass(frozen=True)
class Backup:
    path: Path
    made_at: datetime
    note: str  # empty for the usual ones, which are the only ones that are ever deleted


def backup_folder(database: Path) -> Path:
    return database.parent / "backups"


def list_backups(database: Path) -> list[Backup]:
    """Only files with a name that we make, the oldest first."""
    ours = re.compile(
        rf"{re.escape(database.stem)}-(\d{{8}}T\d{{6}}Z)({BEFORE_RESTORE}|{AS_IT_WAS}|)\.db"
    )
    found = []
    folder = backup_folder(database)
    for path in folder.iterdir() if folder.is_dir() else ():
        if (match := ours.fullmatch(path.name)) and path.is_file():
            try:
                made_at = datetime.strptime(match[1], TIME_FORMAT).replace(tzinfo=UTC)
            except ValueError:  # like month 13
                continue
            found.append(Backup(path, made_at, match[2]))
    return sorted(found, key=lambda backup: backup.path.name)


def remove(path: Path) -> None:
    """With the files that SQLite puts beside it, which must never meet another database."""
    for suffix in (*SIDE_FILES, ""):
        Path(f"{path}{suffix}").unlink(missing_ok=True)


def create_private(path: Path) -> int:
    return os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)


def sync(path: Path) -> None:
    """Really on the disk, also when the power fails. For a folder: the names in it."""
    descriptor = os.open(path, os.O_RDONLY)
    try:
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


def connect(path: Path, seconds: float = 10) -> sqlite3.Connection:
    """Never makes a new database."""
    uri = f"{path.resolve().as_uri()}?mode=rw"
    return sqlite3.connect(uri, uri=True, timeout=seconds, isolation_level=None)


def is_damage(error: sqlite3.DatabaseError) -> bool:
    code = getattr(error, "sqlite_errorcode", 0) & 0xFF
    return code in (sqlite3.SQLITE_CORRUPT, sqlite3.SQLITE_NOTADB)


def check(path: Path) -> Contents:
    """Raises a BackupError unless it's a whole database of this app, which we can use."""
    try:
        with closing(connect(path)) as connection:
            connection.execute("PRAGMA trusted_schema = OFF")
            _check_schema(connection)
            if connection.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
                raise BackupError("The file is damaged.")
            if connection.execute("PRAGMA foreign_key_check").fetchone():
                raise BackupError("The file is damaged: some of its data belongs to nothing.")
            return _contents(connection)
    except sqlite3.DatabaseError as error:
        if is_damage(error):
            raise BackupError("The file is damaged, or not a database.") from error
        raise


def _tables(connection: sqlite3.Connection) -> set[str]:
    return {name for (name,) in connection.execute("SELECT name FROM pragma_table_list")}


def _check_schema(connection: sqlite3.Connection) -> None:
    parts = connection.execute(
        "SELECT type, name FROM sqlite_schema WHERE name NOT LIKE 'sqlite\\_%' ESCAPE '\\'"
    ).fetchall()
    tables = {name for kind, name in parts if kind == "table"}
    if not tables >= FIRST_TABLES or any(kind not in ("table", "index") for kind, _ in parts):
        raise BackupError("The file isn't a database of Pick & Roll.")
    known = Base.metadata.tables
    unknown, missing = tables - known.keys(), set()
    for table in tables & known.keys():
        rows = connection.execute("SELECT name FROM pragma_table_info(?)", (table,))
        columns, ours = {name for (name,) in rows}, set(known[table].columns.keys())
        unknown |= {f"{table}.{column}" for column in columns - ours}
        missing |= {(table, column) for column in ours - columns} - ADDED_COLUMNS
    # The app only ever got more tables and columns. If one is removed some day, allow it here.
    if unknown:
        raise BackupError("The file is from a newer version of the app. Update the app first.")
    if missing:
        raise BackupError("The file is from a version of the app that this one can't read.")


def _contents(connection: sqlite3.Connection) -> Contents:
    def one(query: str, *values: str) -> str | int | None:
        row = connection.execute(query, values).fetchone()
        return row and row[0]

    has_meta = "meta" in _tables(connection)
    fact = "SELECT value FROM meta WHERE key = ?"
    made_at = one(fact, MADE_AT) if has_meta else None
    try:
        time = datetime.fromisoformat(str(made_at)) if made_at else None
    except ValueError:
        time = None
    return Contents(
        accounts=int(one("SELECT count(*) FROM users") or 0),
        picks=int(one("SELECT count(*) FROM picks") or 0),
        is_sample=has_meta and one(fact, SAMPLE_KEY) is not None,
        made_at=time,
    )


def clean(path: Path, made_at: datetime | None) -> None:
    """Take the logins out of a copy, and make it a single file. A crash here spoils the copy."""
    with closing(connect(path)) as connection:
        connection.execute("PRAGMA journal_mode = DELETE")  # was WAL, with files beside it
        connection.execute("PRAGMA journal_mode = OFF")  # or the logins would be written there
        connection.execute("PRAGMA secure_delete = ON")
        connection.execute("DELETE FROM login_sessions")
        if "meta" in _tables(connection):
            connection.execute("DELETE FROM meta WHERE key = ?", (MADE_AT,))
            if made_at:
                values = (MADE_AT, made_at.isoformat())
                connection.execute("INSERT INTO meta (key, value) VALUES (?, ?)", values)
        # Writes everything again, so older logins in the unused parts of the file go too.
        connection.execute("VACUUM")


@contextmanager
def _only_one(folder: Path, name: str) -> Iterator[None]:
    """One backup at a time, so an unfinished file is always from an attempt that broke off."""
    descriptor = os.open(folder / f"{name}.lock", os.O_CREAT | os.O_RDWR, 0o600)
    try:
        fcntl.flock(descriptor, fcntl.LOCK_EX)
        yield
    finally:
        os.close(descriptor)


def make_folder(database: Path) -> Path:
    folder = backup_folder(database)
    folder.mkdir(mode=0o700, exist_ok=True)
    folder.chmod(0o700)
    return folder


def make_backup(database: Path, now: datetime, note: str = "") -> Path:
    """Other people can use the database meanwhile. Call it inside `use_database`."""
    if not database.is_file():
        raise BackupError(f"There is no database at {database}.")
    folder = make_folder(database)
    now = now.astimezone(UTC).replace(microsecond=0)
    final = folder / f"{database.stem}-{now:{TIME_FORMAT}}{note}.db"
    # Not a name that list_backups knows.
    unfinished = folder / f"{database.stem}.unfinished"
    with _only_one(folder, database.stem):
        remove(unfinished)
        try:
            os.close(create_private(unfinished))
            with closing(connect(database)) as source, closing(connect(unfinished)) as copy:
                # In one step: it reads one moment of the database, and in WAL mode writers go on.
                source.backup(copy)
            clean(unfinished, now)
            check(unfinished)
            sync(unfinished)
            os.replace(unfinished, final)
            sync(folder)
        except sqlite3.DatabaseError as error:
            if is_damage(error):
                raise BackupError(f"The database is damaged: {error}.") from error
            raise
        finally:
            remove(unfinished)
        if not note:
            _delete_old(database, final, now)
    return final


def _delete_old(database: Path, newest: Path, now: datetime) -> None:
    """Only after a new one is in its place."""
    others = [
        backup for backup in list_backups(database) if not backup.note and backup.path != newest
    ]
    # Those from the future, made while the computer's clock was wrong, go first.
    others.sort(key=lambda backup: (backup.made_at <= now, backup.made_at))
    for backup in others[: max(0, len(others) - (KEEP - 1))]:
        try:
            backup.path.unlink(missing_ok=True)
        except OSError as error:  # the new backup is fine
            logger.warning("Could not delete an old backup: %s", error)


def is_due(database: Path, now: datetime, every: timedelta) -> bool:
    ages = [now - backup.made_at for backup in list_backups(database) if not backup.note]
    return not any(timedelta() <= age < every for age in ages)


def main(arguments: Sequence[str] = ()) -> int:
    parser = argparse.ArgumentParser(prog="python -m app.backup", description="Make a backup now.")
    parser.add_argument("--list", action="store_true", help="show the backups there are")
    options = parser.parse_args(arguments)
    database = load_settings().database_path.resolve()
    if options.list:
        for backup in list_backups(database):
            size = backup.path.stat().st_size / 1_000_000
            print(f"{backup.path.name}  {backup.made_at:%Y-%m-%d %H:%M} UTC  {size:.1f} MB")
        return 0
    try:
        if not database.is_file():
            raise BackupError(f"There is no database at {database}.")
        with use_database(database):
            print(make_backup(database, SystemClock().now()))
    except (BackupError, DatabaseInUse, OSError, sqlite3.Error) as error:
        print(f"No backup was made. {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
