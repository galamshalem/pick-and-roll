"""Databases from before accounts had an email address."""

import sqlite3
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import timedelta
from pathlib import Path

import pytest

from app.database import create_tables, make_engine
from app.main import create_app
from tests.conftest import NOW_TEXT, PASSWORD, ContractClient, account

OLD_DATABASE = Path(__file__).parent / "before-email-login.sql"


def read(path, query):
    with closing(sqlite3.connect(path)) as connection:
        return connection.execute(query).fetchall()


@pytest.fixture
def old_path(settings):
    with closing(sqlite3.connect(settings.database_path)) as connection:
        connection.executescript(OLD_DATABASE.read_text())
    return settings.database_path


def test_old_account_after_the_upgrade(old_path, settings, clock):
    kept = {
        "users": "SELECT id, username, password_hash, created_at FROM users",
        "picks": "SELECT * FROM picks",
        "sessions": "SELECT * FROM login_sessions",
    }
    before = {name: read(old_path, query) for name, query in kept.items()}
    assert all(len(rows) == 1 for rows in before.values())

    for _ in range(2):  # starting again changes nothing
        with ContractClient(create_app(settings, clock)) as client:
            client.cookies.set("pr_session", "old-session")
            me = {"id": 1, "username": "omer", "email": None, "created_at": NOW_TEXT}
            assert client.get("/api/auth/me").json() == me
            assert client.get("/api/games/old").json()["pick"]["side"] == "home"
        assert {name: read(old_path, query) for name, query in kept.items()} == before


def test_old_account_can_play_in_a_league(old_path, settings, clock):
    """The database is from before leagues, too."""
    tables = "SELECT name FROM sqlite_schema WHERE name LIKE 'league%'"
    assert read(old_path, tables) == []
    pick = read(old_path, "SELECT * FROM picks")
    with ContractClient(create_app(settings, clock)) as client:
        client.cookies.set("pr_session", "old-session")
        assert client.get("/api/leagues").json() == []
        league = client.post("/api/leagues", json={"name": "Friends"}).json()
        clock.time += timedelta(hours=3)  # the old game has started
        picks = client.get(f"/api/leagues/{league['id']}/games/old/picks")
        assert picks.json() == [{"username": "omer", "side": "home"}]
    with ContractClient(create_app(settings, clock)) as client:  # starting again keeps it
        client.cookies.set("pr_session", "old-session")
        assert client.get("/api/leagues").json() == [league]
    assert read(old_path, "SELECT * FROM picks") == pick


def test_old_account_can_change_its_password(old_path, settings, clock):
    with ContractClient(create_app(settings, clock)) as client:
        client.cookies.set("pr_session", "old-session")
        body = {"current_password": PASSWORD, "new_password": "another-test-password"}
        assert client.post("/api/auth/password", json=body).status_code == 204
        assert client.post("/api/auth/password", json=body).status_code == 400
        assert client.get("/api/auth/me").status_code == 200


def test_no_address_never_matches_a_login(old_path, settings, clock):
    with ContractClient(create_app(settings, clock)) as client:
        for email in (None, "", " ", "omer", "null", "None"):
            body = {"email": email, "password": PASSWORD}
            assert client.post("/api/auth/login", json=body).status_code == 422
        body = {"email": "omer@example.com", "password": PASSWORD}
        assert client.post("/api/auth/login", json=body).status_code == 401
        # The old name stays taken, and new accounts work next to it.
        taken = client.post("/api/auth/register", json=account("omer"))
        assert taken.json()["code"] == "username_taken"
        assert client.post("/api/auth/register", json=account("dana")).status_code == 201
        same = client.post(
            "/api/auth/register", json={**account("noa"), "email": "DANA@example.com"}
        )
        assert same.json()["code"] == "email_taken"


def test_upgraded_and_new_databases_are_the_same(old_path, tmp_path):
    new_path = tmp_path / "new.db"
    for path in (old_path, new_path):
        engine = make_engine(path)
        create_tables(engine)
        engine.dispose()
    for query in (
        "SELECT name, type, \"notnull\" FROM pragma_table_info('users') ORDER BY name",
        "SELECT sql FROM sqlite_schema WHERE name = 'ix_users_email'",
        "SELECT name, coll FROM pragma_index_xinfo('ix_users_email')",
    ):
        rows = read(new_path, query)
        assert rows
        assert read(old_path, query) == rows


def test_two_starts_together(old_path):
    def start(_):
        engine = make_engine(old_path)
        create_tables(engine)
        engine.dispose()

    with closing(sqlite3.connect(old_path)) as connection:
        connection.execute("PRAGMA journal_mode = WAL")  # like every database of the app
    with ThreadPoolExecutor(4) as pool:
        list(pool.map(start, range(4)))
    assert read(old_path, "SELECT username, email FROM users") == [("omer", None)]


def test_an_interrupted_upgrade_changes_nothing(old_path, monkeypatch):
    before = read(old_path, "SELECT name, sql FROM sqlite_schema ORDER BY name")
    monkeypatch.setattr("app.nba.TEAMS", [("18", "NY", None)])  # fails after the new column
    engine = make_engine(old_path)
    with pytest.raises(Exception, match="NOT NULL"):
        create_tables(engine)
    engine.dispose()
    assert read(old_path, "SELECT name, sql FROM sqlite_schema ORDER BY name") == before


def test_injuries_from_before_game_time_decisions(settings, clock):
    """They stay as they were until the next import."""
    with ContractClient(create_app(settings, clock)):
        pass
    with closing(sqlite3.connect(settings.database_path)) as connection:
        connection.execute("ALTER TABLE injuries DROP COLUMN game_time_decision")
        connection.execute("INSERT INTO injuries (player_id, status) VALUES ('1', 'out')")
        connection.commit()
    for _ in range(2):
        with ContractClient(create_app(settings, clock)):
            pass
        query = "SELECT player_id, status, game_time_decision FROM injuries"
        assert read(settings.database_path, query) == [("1", "out", 0)]
