"""Puts a backup in the place of the database. The app must be stopped.

python -m app.restore NAME            # one from `python -m app.backup --list`, or a path
python -m app.restore - --yes < FILE  # from standard input
"""

import argparse
import glob
import os
import shutil
import sqlite3
import sys
from collections.abc import Callable, Sequence
from contextlib import closing
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import IO

from app.backup import (
    AS_IT_WAS,
    BEFORE_RESTORE,
    SIDE_FILES,
    TIME_FORMAT,
    BackupError,
    Contents,
    backup_folder,
    check,
    clean,
    connect,
    create_private,
    is_damage,
    make_backup,
    make_folder,
    remove,
    sync,
)
from app.clock import SystemClock
from app.config import load_settings
from app.database import DatabaseInUse, use_database


def _find(name: str, database: Path) -> Path:
    path = backup_folder(database) / name
    if "/" in name or not path.is_file():
        path = Path(name)
    if not path.is_file():
        raise BackupError(f"There is no backup {name}. See: python -m app.backup --list")
    for suffix in ("-wal", "-journal"):
        side = Path(f"{path}{suffix}")
        if side.exists() and side.stat().st_size:
            # A plain copy would miss the newest data.
            raise BackupError(f"{path} is a database in use, or a damaged one, and not a backup.")
    return path


def _copy(source: IO[bytes], target: Path) -> None:
    with open(create_private(target), "wb") as copy:
        shutil.copyfileobj(source, copy)
        copy.flush()
        os.fsync(copy.fileno())


def _become_one_file(database: Path) -> bool:
    """Move everything from the -wal file into the database. False if the database is damaged."""
    try:
        with closing(connect(database, seconds=1)) as connection:
            # SQLite allows this only while nobody else has the database open.
            connection.execute("PRAGMA journal_mode = DELETE")
    except sqlite3.DatabaseError as error:
        if is_damage(error):
            return False
        if getattr(error, "sqlite_errorcode", 0) & 0xFF in (
            sqlite3.SQLITE_BUSY,
            sqlite3.SQLITE_LOCKED,
        ):
            raise DatabaseInUse(f"Another program has {database} open.") from error
        raise
    return True


def _keep_as_it_is(database: Path, now: datetime) -> Path:
    """Every file unchanged, also when SQLite can't read them. The logins stay in it."""
    folder = make_folder(database)
    kept = folder / f"{database.stem}-{now:{TIME_FORMAT}}{AS_IT_WAS}.db"
    unfinished = Path(f"{kept}.unfinished")
    try:
        for suffix in (*SIDE_FILES, ""):  # the database last, so that its name means it's complete
            path = Path(f"{database}{suffix}")
            if path.is_file():
                with path.open("rb") as source:
                    _copy(source, Path(f"{kept}{suffix}") if suffix else unfinished)
        if unfinished.exists():
            os.replace(unfinished, kept)
        sync(folder)
    except BaseException:
        remove(unfinished)
        remove(kept)
        raise
    return kept


def _keep(database: Path, now: datetime) -> Path | None:
    """Usually like a backup. A damaged database can't be made into one, but somebody may still be
    able to save it."""
    if not any(Path(f"{database}{suffix}").is_file() for suffix in ("", *SIDE_FILES)):
        return None
    now = now.astimezone(UTC)
    folder = make_folder(database)
    while any(folder.glob(f"{glob.escape(database.stem)}-{now:{TIME_FORMAT}}-*")):
        now += timedelta(seconds=1)  # never write over one that is kept
    # First, because SQLite can throw away a -wal file that it can't read.
    as_it_was = _keep_as_it_is(database, now)
    try:
        if not database.is_file() or not _become_one_file(database):
            return as_it_was
        kept = make_backup(database, now, BEFORE_RESTORE)
    except BackupError:  # not good enough for a backup
        return as_it_was
    except BaseException:  # nothing will be restored
        remove(as_it_was)
        raise
    remove(as_it_was)
    return kept


def restore(
    source: IO[bytes],
    database: Path,
    now: datetime,
    sample: bool,
    confirm: Callable[[Contents], bool],
) -> tuple[bool, Path | None]:
    """Whether it was done, and where the database of before is kept.

    A crash leaves the old database until `os.replace`, which puts the new one there in one step.
    """
    database = database.resolve()
    database.parent.mkdir(parents=True, exist_ok=True)
    new = Path(f"{database}-restore")
    with use_database(database, alone=True):
        remove(new)  # from an attempt that broke off
        try:
            _copy(source, new)
            contents = check(new)
            if contents.is_sample != sample:
                kinds = ("sample data", "real games") if contents.is_sample else (
                    "real games", "sample data"
                )  # fmt: skip
                raise BackupError(
                    f"The file holds {kinds[0]}, but this database is for {kinds[1]}."
                )
            clean(new, None)
            check(new)
            sync(new)
            if not confirm(contents):
                return False, None
            kept = _keep(database, now)
            # Everything in them is in the database or kept by now. They must go before the new
            # database comes, because SQLite would add their contents to it.
            for suffix in SIDE_FILES:
                Path(f"{database}{suffix}").unlink(missing_ok=True)
            sync(database.parent)
            os.replace(new, database)
            sync(database.parent)
        finally:
            remove(new)
    return True, kept


def _confirm(contents: Contents) -> bool:
    """Nothing but a typed "yes" will do."""
    print("Type yes to restore it: ", end="", flush=True)
    return sys.stdin.readline().strip().lower() == "yes"


def _describe(contents: Contents) -> None:
    made = contents.made_at
    time = f"from {made.astimezone(UTC):%Y-%m-%d %H:%M} UTC" if made else "from an unknown time"
    print(f"This backup is {time}. Accounts: {contents.accounts}. Picks: {contents.picks}.")
    print("Everything newer will be gone from the app, and everybody has to log in again.")


def main(arguments: Sequence[str] = ()) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m app.restore", description="Replace the database with a backup."
    )
    parser.add_argument("backup", metavar="NAME", help="a name or path, or - for standard input")
    parser.add_argument("--yes", action="store_true", help="don't ask")
    options = parser.parse_args(arguments)
    settings = load_settings()
    from_input = options.backup == "-"

    def confirm(contents: Contents) -> bool:
        _describe(contents)
        if options.yes:
            return True
        if from_input:  # which is the file, so there is nobody to ask
            print("Nothing was changed. If this is the right one, run it again with --yes.")
            return False
        if _confirm(contents):
            return True
        print("Nothing was changed.")
        return False

    try:
        now = SystemClock().now()
        where = settings.database_path.resolve()
        if from_input:
            done, kept = restore(sys.stdin.buffer, where, now, settings.sample_data, confirm)
        else:
            with _find(options.backup, where).open("rb") as source:
                done, kept = restore(source, where, now, settings.sample_data, confirm)
    except DatabaseInUse as error:
        print(f"Nothing was restored. {error} Stop the app first.", file=sys.stderr)
        return 1
    except (BackupError, OSError, sqlite3.Error) as error:
        print(f"Nothing was restored. {error}", file=sys.stderr)
        return 1
    if not done:
        return 1
    print(f"Restored to {where}. You can start the app.")
    if kept:
        print(f"The database of before is kept as {kept.name}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
