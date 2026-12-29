"""Rule 5: a game that has reached its tip-off is closed for good: its answers were shown."""

import sqlite3
import threading
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from dataclasses import replace
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select

from app import sample
from app.backup import make_backup
from app.bot import forecaster
from app.bot.forecaster import explain, make_forecasts
from app.database import create_tables, make_engine
from app.espn.scoreboard import import_games, import_month, month_name
from app.main import create_app
from app.models import Forecast, Game, ImportRun, Pick
from app.restore import restore
from app.sample import load_sample
from tests.conftest import NOW, ContractClient
from tests.test_espn import event, final
from tests.test_leagues import create, join
from tests.test_refresh import FakeEspn
from tests.test_upgrade import old_path, read  # noqa: F401

GAME = "401909097"
TIPOFF = datetime(2026, 12, 25, 17, 0, tzinfo=UTC)  # two hours after NOW
MINUTE, HOUR = timedelta(minutes=1), timedelta(hours=1)


def when(moment):
    return f"{moment:%Y-%m-%dT%H:%MZ}"


def scheduled(at=TIPOFF, **changes):
    return event(date=when(at), **changes)


def live(**changes):
    return event("STATUS_IN_PROGRESS", "in", scores=("20", "18"), **changes)


def postponed(**changes):
    return event("STATUS_POSTPONED", "post", **changes)


def makeup(at=TIPOFF + timedelta(days=3), note=True, game=None, **changes):
    """On another day, with a new id."""
    result = game or scheduled(at, id="makeup", **changes)
    if note:
        result["competitions"][0]["notes"] = [{"headline": "Makeup from Dec 25"}]
    return result


@pytest.fixture
def espn(app, clock):
    """Import these events now, as the refresh does."""

    def send(*events, month=None):
        client = FakeEspn()
        client.events = list(events)
        with app.state.session_factory() as db:
            if month:
                import_month(db, client, month, clock)
            else:
                import_games(db, client, "20261225", clock)

    return send


@pytest.fixture
def forecast(db):
    def add(game_id=GAME):
        db.add(
            Forecast(game_id=game_id, home_win_probability=0.7, reasons=["Home"], created_at=NOW)
        )
        db.commit()

    return add


def see(browser, game_id=GAME):
    return browser.get(f"/api/games/{game_id}").json()


def choose(browser, game_id=GAME, side="home"):
    answer = browser.post(f"/api/games/{game_id}/pick", json={"side": side})
    return answer.status_code, answer.json().get("code")


@pytest.fixture
def friends(client, make_client):
    """dana, who never picks, and omer, in one league."""
    omer, league = make_client("omer"), create(client)
    join(omer, league["invite_code"])
    return client, omer, f"/api/leagues/{league['id']}/games/{GAME}/picks"


def closed(friends):
    """Nobody can pick any more, and everything that was shown is still there."""
    client, _, picks = friends
    game = see(client)
    assert (game["revealed"], game["picks_open"], game["pick"]) == (True, False, None)
    assert game["bot"]["side"] == "home"
    assert client.get(picks).json() == [{"username": "omer", "side": "home"}]
    assert choose(client) == (409, "game_locked")
    return True


def still_open(friends):
    client, _, picks = friends
    game = see(client)
    assert (game["revealed"], game["bot"]) == (False, None)
    assert client.get(picks).json()["code"] == "not_started"
    return game["picks_open"]


@pytest.fixture
def before(espn, friends, forecast):
    """The game, with omer's pick and the bot's, two hours before its tip-off."""
    espn(scheduled())
    forecast()
    assert choose(friends[1]) == (201, None)
    assert still_open(friends)


# After the tip-off


def test_delayed_after_the_tipoff(before, espn, friends, clock):
    clock.time = TIPOFF
    assert closed(friends)
    espn(scheduled(TIPOFF + HOUR))
    assert see(friends[0])["tipoff_at"] == "2026-12-25T18:00:00Z"
    assert closed(friends)
    espn(scheduled(TIPOFF + HOUR))  # and again
    assert closed(friends)


@pytest.mark.parametrize("restart", [False, True])
def test_postponed_while_it_was_played(before, espn, friends, clock, restart, settings, db):
    clock.time = TIPOFF + 20 * MINUTE

    def step(*events):
        espn(*events)
        assert closed(friends)
        if restart:
            with ContractClient(create_app(settings, clock)) as again:
                again.cookies = friends[0].cookies
                assert closed((again, *friends[1:]))

    step(live())
    step(postponed())
    clock.time += timedelta(days=1)
    step(postponed(), makeup())
    game = see(friends[0])
    assert (game["status"], game["date"]) == ("scheduled", "2026-12-28")
    clock.time += timedelta(days=2, hours=5)
    step(makeup(game=final(id="makeup", date=when(TIPOFF + timedelta(days=3)))))
    # A pick from before is scored as always.
    pick = see(friends[1])["pick"]
    assert (pick["result"], pick["points"]["total"]) == ("correct", 10)
    assert db.scalars(select(Game.id)).all() == [GAME]


@pytest.mark.parametrize("status", ["STATUS_POSTPONED", "STATUS_CANCELED"])
def test_called_off_after_the_tipoff(before, espn, friends, clock, status):
    """We never saw it live: our last copy was from before."""
    clock.time = TIPOFF + MINUTE
    espn(event(status, "post"))
    assert closed(friends)


def test_live_before_its_time(before, espn, friends, clock):
    clock.time = TIPOFF - MINUTE
    espn(live())
    espn(scheduled(TIPOFF + HOUR))
    assert closed(friends)


def test_a_makeup_while_our_copy_is_still_live(before, espn, friends, clock, db):
    clock.time = TIPOFF + 20 * MINUTE
    espn(live())
    espn(makeup())
    assert db.scalars(select(Game.id)).all() == [GAME]
    assert closed(friends)


def test_whole_months_too(before, espn, friends, clock):
    clock.time = TIPOFF + MINUTE
    espn(postponed(), makeup(), month="202612")
    assert closed(friends)


def test_moved_earlier(before, espn, friends, clock):
    clock.time = TIPOFF - HOUR
    espn(scheduled(TIPOFF - HOUR))
    assert closed(friends)
    espn(scheduled())
    assert closed(friends)


# The makeup game was saved on its own, before ESPN said what it was


def test_a_separate_makeup_that_is_joined(before, espn, friends, clock, db):
    espn(postponed(), makeup(note=False))
    clock.time = TIPOFF + timedelta(days=3)
    assert see(friends[0], "makeup")["revealed"]
    espn(makeup(TIPOFF + timedelta(days=5)))
    assert db.scalars(select(Game.id)).all() == [GAME]
    assert closed(friends)


def test_a_separate_makeup_that_is_in_use(before, espn, friends, clock, db):
    """It can't be joined, but it's the same game, whose answers were shown."""
    clock.time = TIPOFF + MINUTE
    espn(live())
    espn(postponed(), makeup(note=False))
    assert choose(friends[1], "makeup") == (201, None)
    espn(makeup())
    assert db.scalars(select(Game.id)).all() == [GAME, "makeup"]
    assert choose(friends[0], "makeup") == (409, "game_locked")
    assert closed(friends)


# Before the tip-off


def test_postponed_before_the_tipoff_opens_again(before, espn, friends, clock):
    clock.time = TIPOFF - timedelta(seconds=1)
    espn(postponed())
    assert not still_open(friends)
    clock.time = TIPOFF + timedelta(days=1)  # the old time doesn't matter any more
    espn(postponed())
    assert not still_open(friends)
    espn(postponed(), makeup())
    assert still_open(friends)
    assert choose(friends[0], side="away") == (201, None)


def test_moved_before_the_tipoff_stays_open(before, espn, friends, clock):
    clock.time = TIPOFF - timedelta(seconds=1)
    espn(scheduled(TIPOFF + HOUR))
    clock.time = TIPOFF + HOUR - timedelta(seconds=1)
    assert still_open(friends)
    clock.time += timedelta(seconds=1)
    assert closed(friends)


# The bot


def test_no_new_forecast(espn, clock, db):
    espn(scheduled())
    clock.time = TIPOFF + MINUTE
    espn(scheduled(TIPOFF + HOUR))
    for month in ("202610", "202611", "202612"):
        db.add(ImportRun(name=month_name(month), succeeded_at=clock.time))
    db.commit()
    assert make_forecasts(db, clock) == 0
    assert "none is added later" in explain(db, clock.time)[0]
    db.rollback()
    db.scalars(select(Game)).one().revealed = False  # only this kept the bot from it
    db.commit()
    assert make_forecasts(db, clock) == 1


def test_revealed_during_the_calculation(espn, clock, db, monkeypatch):
    espn(scheduled())
    for month in ("202610", "202611", "202612"):
        db.add(ImportRun(name=month_name(month), succeeded_at=clock.time))
    db.commit()
    calculate = forecaster.calculate

    def slow(*args):
        result = calculate(*args)
        espn(live())
        espn(scheduled(TIPOFF + HOUR))
        return result

    monkeypatch.setattr(forecaster, "calculate", slow)
    assert make_forecasts(db, clock) == 0


# At the same moment


def test_a_pick_waits_for_the_import(app, before, friends, clock, db):
    """The import has decided that the game is closed, and hasn't saved it yet."""
    clock.time = TIPOFF - MINUTE
    db.connection().exec_driver_sql("BEGIN IMMEDIATE")
    db.get(Game, GAME, populate_existing=True).revealed = True
    db.flush()
    with ThreadPoolExecutor(1) as pool:
        late = pool.submit(choose, friends[0])
        threading.Event().wait(0.3)
        assert not late.done()
        db.commit()
        assert late.result() == (409, "game_locked")
    assert db.scalars(select(Pick.user_id)).all() == [2]


def test_the_clock_is_read_after_waiting(app, before, friends, clock, db):
    clock.time = TIPOFF - MINUTE
    db.connection().exec_driver_sql("BEGIN IMMEDIATE")
    with ThreadPoolExecutor(1) as pool:
        late = pool.submit(choose, friends[0])
        threading.Event().wait(0.3)
        clock.time = TIPOFF
        db.rollback()
        assert late.result() == (409, "game_locked")


def test_the_tipoff_comes_while_espn_answers(app, before, friends, clock):
    class Slow(FakeEspn):
        def scoreboard(self, dates):
            assert not see(friends[0])["revealed"]
            clock.time = TIPOFF
            assert see(friends[0])["revealed"]
            return {"events": [scheduled(TIPOFF + HOUR)]}

    clock.time = TIPOFF - MINUTE
    with app.state.session_factory() as db:
        import_month(db, Slow(), "202612", clock)
    assert closed(friends)


# Older databases


def add_old_games(path):
    """(id, status, tip-off) from before the column existed."""
    rows = [
        ("past", "scheduled", "2026-12-25 15:00:00.000000", None),
        ("coming", "scheduled", "2026-12-25 15:00:01.000000", None),
        ("live", "live", "2026-12-25 16:00:00.000000", None),
        ("final", "final", "2026-12-24 15:00:00.000000", "home"),
        ("postponed", "postponed", "2026-12-24 15:00:00.000000", None),
    ]
    with closing(sqlite3.connect(path)) as connection:
        connection.executemany(
            "INSERT INTO games (id, espn_id, season, counts_for_record, date, tipoff_at, status,"
            " neutral_site, home_team_id, away_team_id, winner)"
            " VALUES (?1, ?1, 2027, 1, '2026-12-25', ?3, ?2, 0, '18', '24', ?4)",
            rows,
        )
        connection.commit()


REVEALED = [("final", 1), ("live", 1), ("past", 1), ("coming", 0), ("old", 0), ("postponed", 0)]


def test_upgrade(old_path, settings, clock, tmp_path):  # noqa: F811
    add_old_games(old_path)
    query = "SELECT id, revealed FROM games ORDER BY revealed DESC, id"
    for _ in range(2):  # the second start changes nothing
        with ContractClient(create_app(settings, clock)):
            assert read(old_path, query) == REVEALED
        clock.time += timedelta(days=1)
    column = "SELECT type, \"notnull\", dflt_value FROM pragma_table_info('games') {}"
    column = column.format("WHERE name = 'revealed'")
    new = tmp_path / "new.db"
    engine = make_engine(new)
    create_tables(engine)
    engine.dispose()
    assert read(new, column) == read(old_path, column) != []


def test_an_older_backup(old_path, settings, clock, tmp_path):  # noqa: F811
    """Its games are judged at the next start."""
    add_old_games(old_path)
    made = make_backup(old_path, NOW)
    new = tmp_path / "server" / "test.db"
    with made.open("rb") as source:
        restore(source, new, NOW, False, lambda _: True)
    with ContractClient(create_app(replace(settings, database_path=new), clock)):
        query = "SELECT id, revealed FROM games ORDER BY revealed DESC, id"
        assert read(new, query) == REVEALED


# Sample data


def games_of(client, day):
    return client.get("/api/games", params={"date": day}).json()["games"]


def test_the_sample_starts_over_on_a_new_day(client, clock, db):
    load_sample(db, clock)
    clock.time += timedelta(hours=14)  # the evening: every game of today has started
    load_sample(db, clock)
    db.commit()
    assert {game["revealed"] for game in games_of(client, "2026-12-25")} == {True}
    clock.time = NOW + timedelta(days=1)
    load_sample(db, clock)
    [first, *_] = games_of(client, "2026-12-26")
    assert first["picks_open"]
    assert choose(client, first["id"]) == (201, None)
    assert {game["revealed"] for game in games_of(client, "2026-12-25")} == {True}
    assert {game["picks_open"] for game in games_of(client, "2026-12-27")} == {True}


def test_the_commands_of_the_sample_close_a_game(app, client, clock, db, monkeypatch):
    load_sample(db, clock)
    monkeypatch.setenv("DATABASE_PATH", str(app.state.settings.database_path))
    game_id = games_of(client, "2026-12-25")[0]["id"]
    assert sample.main(["start", game_id, "10", "8"]) == 0
    db.rollback()
    assert db.get(Game, game_id, populate_existing=True).revealed
    assert see(client, game_id)["revealed"]
    load_sample(db, clock)  # like a restart: the sample starts over
    assert see(client, game_id)["picks_open"]
