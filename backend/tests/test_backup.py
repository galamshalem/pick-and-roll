"""Backups, restoring, and a new password. Every database here is in a temporary folder."""

import io
import logging
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import threading
from contextlib import closing
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest

from app import backup, restore, sample, set_password
from app.backup import BackupError, check, list_backups, make_backup
from app.config import DATA_DIR, Settings
from app.database import DatabaseInUse, use_database
from app.espn.__main__ import main as import_games
from app.main import create_app
from app.refresh import BackupMaker
from tests.conftest import NOW, PASSWORD, ContractClient, account
from tests.test_league_pictures import put
from tests.test_leagues import create
from tests.test_upgrade import OLD_DATABASE, read

DAY = timedelta(days=1)


@pytest.fixture
def path(settings, clock, monkeypatch):
    """A database with dana's account and league, after the app has stopped."""
    monkeypatch.setenv("DATABASE_PATH", str(settings.database_path))
    with ContractClient(create_app(settings, clock)) as client:
        client.post("/api/auth/register", json=account("dana"))
        league = create(client)
        put(client, league)
    return settings.database_path


def change(path, query, *values):
    with closing(sqlite3.connect(path)) as connection:
        connection.execute(query, values)
        connection.commit()


def add_user(path, name):
    query = "INSERT INTO users (username, password_hash, created_at) VALUES (?, 'x', '2026-01-01')"
    change(path, query, name)


def names(path):
    return [name for (name,) in read(path, "SELECT username FROM users ORDER BY id")]


def files(folder):
    return sorted(item.name for item in folder.iterdir())


def rebuild(path, script):
    with closing(sqlite3.connect(path)) as connection:
        connection.executescript(script)
    return path


# Making one


def test_a_complete_private_single_file(path):
    made = make_backup(path, NOW)
    assert made == path.parent / "backups" / "test-20261225T150000Z.db"
    assert files(made.parent) == ["test-20261225T150000Z.db", "test.lock"]
    assert made.stat().st_mode & 0o777 == 0o600
    assert made.parent.stat().st_mode & 0o777 == 0o700
    assert made.read_bytes()[18:20] == b"\x01\x01"  # not WAL, so it never needs other files
    assert names(made) == ["dana"]
    for table in ("leagues", "league_members", "league_pictures", "teams"):
        assert read(made, f"SELECT * FROM {table}") == read(path, f"SELECT * FROM {table}")
    contents = check(made)
    assert (contents.accounts, contents.picks, contents.made_at) == (1, 0, NOW)
    assert files(made.parent) == ["test-20261225T150000Z.db", "test.lock"]


def test_no_logins_anywhere_in_the_file(path):
    def token(number):
        return f"{number:04}-secret-token-".ljust(64, "x")

    with closing(sqlite3.connect(path)) as connection:
        rows = [(token(number), 1, "2027-01-01") for number in range(3000)]
        connection.executemany("INSERT INTO login_sessions VALUES (?, ?, ?)", rows)
        connection.commit()
        # Ended logins stay in unused parts of the database.
        connection.execute("DELETE FROM login_sessions WHERE token_hash < '2'")
        connection.commit()
    assert b"secret-token" in path.read_bytes()
    made = make_backup(path, NOW)
    assert b"secret-token" not in made.read_bytes()
    assert read(made, "SELECT * FROM login_sessions") == []
    assert len(read(path, "SELECT * FROM login_sessions")) >= 1000


def test_while_others_write(path):
    """The two rows of one transaction are both there or both not, and nobody waits long."""
    stop, written = threading.Event(), []

    def write():
        with closing(sqlite3.connect(path, timeout=5)) as connection:
            while not stop.is_set():
                number = len(written)
                for side in ("a", "b"):
                    connection.execute(
                        "INSERT INTO meta VALUES (?, ?)", (f"{side}{number}", "x" * 2000)
                    )
                connection.commit()
                written.append(number)

    writer = threading.Thread(target=write)
    writer.start()
    progress = 0
    try:
        for number in range(8):
            before = len(written)
            made = make_backup(path, NOW + number * DAY)
            keys = {key for (key,) in read(made, "SELECT key FROM meta") if key[1:].isdigit()}
            assert {key[1:] for key in keys if key[0] == "a"} == {
                key[1:] for key in keys if key[0] == "b"
            }
            assert len(keys) >= 2 * before  # also what is only in the -wal file
            progress += len(written) - before
        assert progress > 0
    finally:
        stop.set()
        writer.join()


def test_only_the_newest_14_are_kept(path):
    folder = path.parent / "backups"
    folder.mkdir()
    others = [
        "test-20200101T000000Z-before-restore.db",
        "test-20200101T000000Z-as-it-was-before-restore.db",
        "test-20201301T000000Z.db",  # there is no month 13
        "test-20200101.db",
        "test-20200101T000000Z.db.gz",
        "other-20200101T000000Z.db",
        "my-test-20200101T000000Z.db",
        "notes.txt",
    ]
    for name in others:
        (folder / name).write_text("not ours to delete")
    made = [make_backup(path, NOW + number * DAY).name for number in range(16)]
    assert files(folder) == sorted([*others, *made[-14:], "test.lock"])


def test_backups_from_the_future_go_first(path):
    """They were made while the computer's clock was wrong."""
    for number in range(20):
        make_backup(path, NOW + (1000 + number) * DAY)
    new = [make_backup(path, NOW + number * DAY) for number in range(3)]
    assert all(made.exists() for made in new)
    assert len(list_backups(path)) == 14


def fail(*_):
    raise sqlite3.OperationalError("database or disk is full")


@pytest.mark.parametrize("step", ["clean", "check", "sync"])
def test_a_failed_one_replaces_nothing(path, monkeypatch, step):
    good = make_backup(path, NOW)
    before = good.read_bytes()
    monkeypatch.setattr(backup, step, fail)
    for time in (NOW, NOW + DAY):
        with pytest.raises(sqlite3.OperationalError):
            make_backup(path, time)
    assert files(good.parent) == [good.name, "test.lock"]
    assert good.read_bytes() == before


def test_leftovers_are_cleaned_up(path):
    folder = backup.make_folder(path)
    for suffix in ("", "-journal", "-wal"):
        (folder / f"test.unfinished{suffix}").write_text("half")
    made = make_backup(path, NOW)
    assert files(folder) == [made.name, "test.lock"]


def test_a_damaged_database_is_not_backed_up(path):
    make_backup(path, NOW)
    damage(path)
    with pytest.raises(BackupError, match="damaged"):
        make_backup(path, NOW + DAY)
    assert len(list_backups(path)) == 1


def damage(path):
    """In the middle, so it still opens."""
    data = bytearray(path.read_bytes())
    for page in range(2, len(data) // 4096):
        data[page * 4096 : page * 4096 + 200] = b"\xff" * 200
    path.write_bytes(data)


def test_command(path, capsys):
    add_user(path, "omer")
    assert backup.main() == 0
    made = Path(capsys.readouterr().out.strip())
    assert names(made) == ["dana", "omer"]
    assert abs(list_backups(path)[0].made_at - datetime.now(UTC)) < timedelta(minutes=1)
    assert backup.main(["--list"]) == 0
    line = rf"{made.name}  \d{{4}}-\d\d-\d\d \d\d:\d\d UTC  \d\.\d MB\n"
    assert re.fullmatch(line, capsys.readouterr().out)


def test_command_problems(path, capsys, monkeypatch, tmp_path):
    folder = backup.make_folder(path)
    monkeypatch.setattr(Path, "chmod", lambda *_: None)
    os.chmod(folder, 0o500)
    assert backup.main() == 1
    assert "Permission denied" in capsys.readouterr().err
    os.chmod(folder, 0o700)
    with use_database(path, alone=True):
        assert backup.main() == 1
    assert "is being restored" in capsys.readouterr().err
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "none" / "x.db"))
    assert backup.main() == 1
    assert "There is no database" in capsys.readouterr().err
    assert backup.main(["--list"]) == 0
    assert not (tmp_path / "none").exists()


# Every day


@pytest.fixture
def maker(app, settings, clock):
    return BackupMaker(app.state.session_factory, clock, settings.database_path)


def test_once_a_day(maker, settings, clock):
    def made():
        assert maker.refresh() == 60
        return len(list_backups(settings.database_path))

    assert [made(), made()] == [1, 1]
    clock.time += DAY - timedelta(seconds=1)
    assert made() == 1
    clock.time += timedelta(seconds=1)
    assert [made(), made()] == [2, 2]
    clock.time -= 10 * DAY  # the clock was wrong: those are from the future now
    assert [made(), made()] == [3, 3]


def test_a_failure_is_logged_and_tried_again(maker, settings, clock, caplog, monkeypatch):
    monkeypatch.setattr(backup, "clean", fail)
    for _ in range(3):
        assert maker.refresh() == 60
    assert caplog.text.count("No backup was made") == 1
    assert "disk is full" in caplog.text
    monkeypatch.undo()
    assert maker.refresh() == 60
    assert list_backups(settings.database_path) == []
    clock.time += timedelta(minutes=1)
    maker.refresh()
    assert len(list_backups(settings.database_path)) == 1


def test_the_app_makes_them_only_for_real_games(tmp_path, clock, monkeypatch):
    started = []
    for kind in ("GameRefresher", "TeamRefresher", "ForecastMaker", "BackupMaker"):
        monkeypatch.setattr(f"app.refresh.{kind}.start", lambda self: started.append(self.name))
        monkeypatch.setattr(f"app.refresh.{kind}.wait_until_stopped", lambda *_: None)
    real = Settings(database_path=tmp_path / "real.db")
    demo = replace(real, database_path=tmp_path / "sample.db", sample_data=True)
    for settings in (real, demo):
        with ContractClient(create_app(settings, clock)):
            pass
    assert started.count("backups") == 1


# The lock


def test_only_a_restore_needs_the_database_alone(tmp_path):
    path = tmp_path / "x.db"
    with (
        use_database(path),
        use_database(path),  # like two servers of a developer
        pytest.raises(DatabaseInUse, match="app is running"),
        use_database(path, alone=True),
    ):
        pass
    with use_database(path, alone=True):
        for alone in (True, False):
            with pytest.raises(DatabaseInUse), use_database(path, alone=alone):
                pass
    link = tmp_path / "link.db"
    link.symlink_to(path)
    with use_database(link), pytest.raises(DatabaseInUse), use_database(path, alone=True):
        pass


def test_the_lock_goes_with_a_killed_program(tmp_path):
    code = (
        "import sys, time; from pathlib import Path; from app.database import use_database\n"
        "with use_database(Path(sys.argv[1])): print('locked', flush=True); time.sleep(60)"
    )
    path = tmp_path / "x.db"
    process = subprocess.Popen(
        [sys.executable, "-c", code, path], cwd=DATA_DIR.parent, stdout=subprocess.PIPE
    )
    try:
        assert process.stdout.readline() == b"locked\n"
        with pytest.raises(DatabaseInUse), use_database(path, alone=True):
            pass
    finally:
        process.kill()
        process.communicate()
    with use_database(path, alone=True):
        pass


def test_other_commands_wait_for_a_restore(tmp_path, monkeypatch, capsys):
    path = tmp_path / "x.db"
    monkeypatch.setenv("DATABASE_PATH", str(path))
    assert sample.main() == 0
    with use_database(path, alone=True):
        assert sample.main() == 1
        assert sample.main(["finish", "1", "100", "90"]) == 1
        assert import_games(["2026-12-25"]) == 1
        assert set_password.main(["dana@example.com"]) == 1
    assert capsys.readouterr().err.count("is being restored") == 4


def test_the_app_does_not_start_during_a_restore(settings, path, clock):
    with (
        use_database(path, alone=True),
        pytest.raises(DatabaseInUse),
        ContractClient(create_app(settings, clock)),
    ):
        pass


# Restoring


def answer(monkeypatch, text):
    monkeypatch.setattr(sys, "stdin", io.TextIOWrapper(io.BytesIO(text)))


def kept(path, note="-before-restore"):
    return [made.path for made in list_backups(path) if made.note == note]


def test_restore(path, settings, clock, monkeypatch, capsys):
    made = make_backup(path, NOW)
    add_user(path, "omer")
    answer(monkeypatch, b"yes\n")
    assert restore.main([made.name]) == 0
    out = capsys.readouterr().out
    assert "This backup is from 2026-12-25 15:00 UTC. Accounts: 1. Picks: 0." in out
    assert names(path) == ["dana"]
    assert path.stat().st_mode & 0o777 == 0o600
    assert read(path, "SELECT * FROM login_sessions") == []
    assert read(path, "SELECT * FROM meta") == []
    [before] = kept(path)
    assert before.name in out
    assert names(before) == ["dana", "omer"]
    assert files(path.parent) == ["backups", "test.db", "test.db-lock"]

    with ContractClient(create_app(settings, clock)) as client:
        assert client.get("/api/auth/me").status_code == 401
        login = {"email": "dana@example.com", "password": PASSWORD}
        assert client.post("/api/auth/login", json=login).status_code == 200
        [league] = client.get("/api/leagues").json()
        assert client.get(league["picture_url"]).status_code == 200
    assert restore.main([str(before), "--yes"]) == 0  # and back again
    assert names(path) == ["dana", "omer"]


@pytest.mark.parametrize("text", [b"", b"\n", b"no\n", b"y\n"])
def test_anything_but_yes_changes_nothing(path, monkeypatch, capsys, text):
    made = make_backup(path, NOW)
    add_user(path, "omer")
    before = files(path.parent), path.read_bytes()
    answer(monkeypatch, text)
    assert restore.main([made.name]) == 1
    assert "Nothing was changed" in capsys.readouterr().out
    assert (files(path.parent), path.read_bytes()) == before
    assert kept(path) == []


def test_from_standard_input(path, monkeypatch, capsys):
    data = make_backup(path, NOW).read_bytes()
    add_user(path, "omer")
    answer(monkeypatch, data)
    assert restore.main(["-"]) == 1  # nobody can be asked
    out = capsys.readouterr().out
    assert "2026-12-25 15:00 UTC" in out
    assert "--yes" in out
    assert names(path) == ["dana", "omer"]
    answer(monkeypatch, data)
    assert restore.main(["-", "--yes"]) == 0
    assert names(path) == ["dana"]
    for broken in (b"", data[: len(data) // 2]):
        answer(monkeypatch, broken)
        assert restore.main(["-", "--yes"]) == 1
    assert names(path) == ["dana"]


def test_a_new_server_has_no_database_yet(path, monkeypatch, tmp_path):
    made = make_backup(path, NOW)
    new = tmp_path / "new" / "test.db"
    monkeypatch.setenv("DATABASE_PATH", str(new))
    assert restore.main([str(made), "--yes"]) == 0
    assert names(new) == ["dana"]
    assert files(new.parent) == ["test.db", "test.db-lock"]


def test_not_while_the_app_runs(path, settings, clock, capsys):
    made = make_backup(path, NOW)
    add_user(path, "omer")
    with ContractClient(create_app(settings, clock)) as client:
        assert restore.main([made.name, "--yes"]) == 1
        assert "Stop the app first" in capsys.readouterr().err
        assert client.get("/api/health").status_code == 200
    assert names(path) == ["dana", "omer"]


def test_not_while_another_program_has_it_open(path, capsys):
    """One that doesn't know our lock, like the sqlite3 command."""
    made = make_backup(path, NOW)
    with closing(sqlite3.connect(path)) as other:
        other.execute("SELECT * FROM users").fetchall()
        assert restore.main([made.name, "--yes"]) == 1
        assert "Another program" in capsys.readouterr().err
        other.execute("DELETE FROM users WHERE id = 99")
        other.commit()
    assert names(path) == ["dana"]
    assert files(made.parent) == [made.name, "test.lock"]


def test_a_backup_from_before_the_bench_was_kept(path):
    made = make_backup(path, NOW)
    change(made, "ALTER TABLE game_details DROP COLUMN benched")
    check(made)


def a_damaged_file(file, made):
    shutil.copy(made, file)
    damage(file)


def loose_ends(file, made):
    shutil.copy(made, file)
    change(file, "INSERT INTO league_members VALUES (77, 1, '2026-01-01')")


def a_newer_table(file, made):
    shutil.copy(made, file)
    change(file, "CREATE TABLE trophies (id INTEGER)")


def a_newer_column(file, made):
    shutil.copy(made, file)
    change(file, "ALTER TABLE users ADD COLUMN nickname TEXT")


def a_missing_column(file, made):
    shutil.copy(made, file)
    change(file, "ALTER TABLE leagues DROP COLUMN name")


def with_a_trigger(file, made):
    shutil.copy(made, file)
    change(file, "CREATE TRIGGER t AFTER DELETE ON users BEGIN DELETE FROM picks; END")


def with_sample_data(file, made):
    shutil.copy(made, file)
    change(file, "INSERT INTO meta VALUES ('sample_data', 'true')")


def in_use(file, made):
    shutil.copy(made, file)
    Path(f"{file}-wal").write_text("newer data")


@pytest.mark.parametrize(
    ("spoil", "reason"),
    [
        (a_damaged_file, "damaged"),
        (loose_ends, "belongs to nothing"),
        (lambda file, _: file.write_bytes(b""), "isn't a database of Pick & Roll"),
        (lambda file, _: file.write_text("hello " * 1000), "not a database"),
        (lambda file, _: change(file, "CREATE TABLE books (id INTEGER)"), "isn't a database of"),
        (with_a_trigger, "isn't a database of"),
        (a_newer_table, "newer version"),
        (a_newer_column, "newer version"),
        (a_missing_column, "can't read"),
        (with_sample_data, "holds sample data"),
        (in_use, "in use"),
        (lambda *_: None, "There is no backup"),
    ],
)
def test_wrong_files_are_refused(path, tmp_path, capsys, spoil, reason):
    file = tmp_path / "file.db"
    spoil(file, make_backup(path, NOW))
    before = path.read_bytes()
    assert restore.main([str(file), "--yes"]) == 1
    assert reason in capsys.readouterr().err
    assert path.read_bytes() == before
    assert kept(path) == []
    assert not Path(f"{path}-restore").exists()


def test_real_games_do_not_go_into_the_sample(path, monkeypatch, capsys):
    made = make_backup(path, NOW)
    monkeypatch.setenv("SAMPLE_DATA", "true")
    assert restore.main([made.name, "--yes"]) == 1
    assert "holds real games" in capsys.readouterr().err


@pytest.mark.parametrize("wal", [False, True])
def test_old_versions_are_upgraded_at_the_next_start(path, settings, clock, tmp_path, wal):
    before_pictures = shutil.copy(make_backup(path, NOW), tmp_path / "before-pictures.db")
    change(before_pictures, "DROP TABLE league_pictures")
    before_email = rebuild(tmp_path / "before-email.db", OLD_DATABASE.read_text())
    if wal:  # a plain copy of a database, not made by our command
        with closing(sqlite3.connect(before_email)) as connection:
            connection.execute("PRAGMA journal_mode = WAL")
    assert restore.main([str(before_pictures), "--yes"]) == 0
    with ContractClient(create_app(settings, clock)) as client:
        login = {"email": "dana@example.com", "password": PASSWORD}
        assert client.post("/api/auth/login", json=login).status_code == 200
        [league] = client.get("/api/leagues").json()
        assert league["picture_url"] is None
        assert put(client, league).status_code == 200
    assert restore.main([str(before_email), "--yes"]) == 0
    with ContractClient(create_app(settings, clock)):
        assert read(path, "SELECT username, email FROM users") == [("omer", None)]
        assert len(read(path, "SELECT * FROM picks")) == 1


def test_a_damaged_database_is_kept_as_it_is(path):
    """With the files beside it, and none of them reaches the restored one."""
    made = make_backup(path, NOW)
    rubbish = {"": b"rubbish" * 1000, "-wal": b"wal", "-shm": b"shm"}
    for suffix, data in rubbish.items():
        Path(f"{path}{suffix}").write_bytes(data)
    assert restore.main([made.name, "--yes"]) == 0
    assert names(path) == ["dana"]
    [old] = kept(path, "-as-it-was-before-restore")
    for suffix, data in rubbish.items():
        assert Path(f"{old}{suffix}").read_bytes() == data
        assert Path(f"{old}{suffix}").stat().st_mode & 0o777 == 0o600
    assert files(path.parent) == ["backups", "test.db", "test.db-lock"]


def test_the_newest_data_is_kept_too(path):
    """A killed app leaves it in the -wal file."""
    made = make_backup(path, NOW)
    kill = (
        "import os, sqlite3, sys; c = sqlite3.connect(sys.argv[1])\n"
        "c.execute(\"INSERT INTO meta VALUES ('newest', 'x')\"); c.commit(); os._exit(9)"
    )
    subprocess.run([sys.executable, "-c", kill, path])
    assert Path(f"{path}-wal").stat().st_size
    assert restore.main([made.name, "--yes"]) == 0
    assert read(path, "SELECT * FROM meta") == []
    assert read(kept(path)[0], "SELECT value FROM meta WHERE key = 'newest'") == [("x",)]


def test_no_room_to_keep_the_old_one(path, monkeypatch, capsys):
    made = make_backup(path, NOW)
    add_user(path, "omer")
    monkeypatch.setattr(restore, "make_backup", fail)
    assert restore.main([made.name, "--yes"]) == 1
    assert "disk is full" in capsys.readouterr().err
    assert names(path) == ["dana", "omer"]
    assert files(made.parent) == [made.name, "test.lock"]
    assert not Path(f"{path}-restore").exists()


# Ends the program at the given call to the system, like a power cut.
CRASH = """
import os, sys
left = int(sys.argv[2])
def crashing(real):
    def call(*args, **options):
        global left
        left -= 1
        if left < 0:
            os._exit(9)
        return real(*args, **options)
    return call
import app.restore
for name in ("open", "fsync", "replace", "unlink"):
    setattr(os, name, crashing(getattr(os, name)))
sys.exit(app.restore.main([sys.argv[1], "--yes"]))
"""


@pytest.mark.parametrize("damaged", [False, True])
def test_a_crash_at_any_moment(path, tmp_path, damaged):
    made = make_backup(path, NOW)
    add_user(path, "omer")
    if damaged:
        damage(path)
    original = tmp_path / "original"
    shutil.copytree(path.parent, original, ignore=lambda *_: ["original", "tries"])
    old = path.read_bytes()
    seen = set()
    for calls in range(100):
        folder = tmp_path / "tries" / str(calls)
        shutil.copytree(original, folder)
        database = folder / "test.db"
        result = subprocess.run(
            [sys.executable, "-c", CRASH, made.name, str(calls)],
            cwd=DATA_DIR.parent,
            env={"DATABASE_PATH": str(database)},
            capture_output=True,
            text=True,
        )
        now = database.read_bytes()
        is_old = now == old if damaged else names(database) == ["dana", "omer"]
        if not is_old:
            assert names(database) == ["dana"]
            check(database)
            assert not Path(f"{database}-wal").exists()
            assert kept(database) + kept(database, "-as-it-was-before-restore")
        seen.add(is_old)
        if result.returncode == 0:
            assert calls > 5
            break
        assert result.returncode == 9, result.stderr
        # Trying again works, whatever was left behind.
        if calls % 5 == 0:
            again = {"DATABASE_PATH": str(database)}
            command = [sys.executable, "-m", "app.restore", made.name, "--yes"]
            done = subprocess.run(command, cwd=DATA_DIR.parent, env=again, capture_output=True)
            assert done.returncode == 0, done.stderr
            assert names(database) == ["dana"]
            assert not Path(f"{database}-restore").exists()
    else:
        raise AssertionError("It never finished")
    assert seen == {True, False}


# A new password


def new_password(output):
    return re.search(r"only this once: (\S+)", output)[1]


@pytest.mark.parametrize("typed", [False, True])
def test_set_password(client, app, make_client, monkeypatch, capsys, caplog, typed):
    """While the app runs."""
    caplog.set_level(logging.DEBUG)
    omer = make_client("omer")
    monkeypatch.setenv("DATABASE_PATH", str(app.state.settings.database_path))
    answer(monkeypatch, b" DANA@example.com\n")
    assert set_password.main([] if typed else ["Dana@Example.com"]) == 0
    out = capsys.readouterr().out
    password = new_password(out)
    assert re.fullmatch(r"([bdfgkmnprstz][aeiou]){2}(-([bdfgkmnprstz][aeiou]){2}){4}", password)
    assert password not in caplog.text
    assert "dana" not in caplog.text.lower()

    assert client.get("/api/auth/me").status_code == 401
    assert omer.get("/api/auth/me").status_code == 200
    login = {"email": "dana@example.com", "password": PASSWORD}
    assert client.post("/api/auth/login", json=login).status_code == 401
    assert client.post("/api/auth/login", json={**login, "password": password}).status_code == 200
    own = {"current_password": password, "new_password": "my-own-password"}
    assert client.post("/api/auth/password", json=own).status_code == 204


@pytest.mark.parametrize("email", ["nobody@example.com", "dana", ""])
def test_set_password_for_nobody(client, app, monkeypatch, capsys, email):
    monkeypatch.setenv("DATABASE_PATH", str(app.state.settings.database_path))
    assert set_password.main([email]) == 1
    result = capsys.readouterr()
    assert "No account has that email address" in result.err
    assert result.out == ""
    assert client.get("/api/auth/me").status_code == 200


def test_set_password_without_a_database(tmp_path, monkeypatch, capsys):
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "none.db"))
    assert set_password.main(["dana@example.com"]) == 1
    assert "There is no database" in capsys.readouterr().err
    assert files(tmp_path) == []


def test_set_password_hides_the_address_when_the_database_fails(tmp_path, monkeypatch, capsys):
    old = rebuild(tmp_path / "old.db", OLD_DATABASE.read_text())  # has no email column yet
    monkeypatch.setenv("DATABASE_PATH", str(old))
    assert set_password.main(["dana@example.com"]) == 1
    error = capsys.readouterr().err
    assert "no such column" in error
    assert "dana" not in error


def test_passwords_differ():
    assert len({set_password.new_password() for _ in range(100)}) == 100


def test_no_room_for_a_copy(path, monkeypatch, capsys):
    made = make_backup(path, NOW)
    add_user(path, "omer")
    real = restore._copy

    def copy(source, target):
        real(source, target)
        if "as-it-was" in target.name:
            raise OSError(28, "No space left on device")

    monkeypatch.setattr(restore, "_copy", copy)
    assert restore.main([made.name, "--yes"]) == 1
    assert "No space left" in capsys.readouterr().err
    assert names(path) == ["dana", "omer"]
    assert files(made.parent) == [made.name, "test.lock"]
