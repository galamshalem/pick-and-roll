"""The bot on real games: when forecasts are made, and that they are the tested ones."""

import logging
import shutil
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app.bot import forecaster
from app.bot.forecaster import NoForecasts, calculate, explain, is_complete_until, make_forecasts
from app.bot.history import read_season, season_path
from app.bot.model import forecast_games
from app.bot.settings import FINAL_SETTINGS
from app.config import Settings
from app.espn.scoreboard import month_name
from app.main import create_app
from app.models import Forecast, Game, ImportRun
from app.nba import season_months
from app.refresh import ForecastMaker
from tests.conftest import NOW
from tests.test_espn import event
from tests.test_games import pick
from tests.test_refresh import FakeEspn


@pytest.fixture
def complete(db):
    """Mark this season's months as imported."""

    def mark(months=("202610", "202611", "202612"), at=NOW):
        for month in months:
            db.merge(ImportRun(name=month_name(month), succeeded_at=at))
        db.commit()

    return mark


@pytest.fixture
def make(app, clock):
    def run(**options):
        with app.state.session_factory() as session:
            return make_forecasts(session, clock, **options)

    return run


def saved(db):
    return {
        row.game_id: (row.home_win_probability, row.reasons, row.created_at)
        for row in db.scalars(select(Forecast).execution_options(populate_existing=True))
    }


# The same as the tested code


@pytest.mark.parametrize("day", [date(2025, 1, 15), date(2025, 4, 25), date(2024, 12, 17)])
def test_equal_to_the_tested_model_on_a_past_day(db, clock, make, complete, day):
    """2024-25 from the database, with games in the play-offs and the NBA Cup final."""
    season = read_season(2025)
    history = [game for year in (2023, 2024) for game in read_season(year)]
    expected = dict(
        zip(
            ((game.date, game.home) for game in [*history, *season]),
            forecast_games([*history, *season], FINAL_SETTINGS),
            strict=True,
        )
    )
    for number, game in enumerate(season):
        played = game.date < day
        db.add(
            Game(
                id=str(number),
                espn_id=str(number),
                season=2025,
                counts_for_record=game.counts,
                date=game.date,
                tipoff_at=game.tipoff_at,
                status="final" if played else "scheduled",
                winner=("home" if game.home_won else "away") if played else None,
                home_score=game.home_score if played else None,
                away_score=game.away_score if played else None,
                neutral_site=game.neutral_site,
                home_team_id=game.home,
                away_team_id=game.away,
            )
        )
    clock.time = datetime(day.year, day.month, day.day, 14, 0, tzinfo=UTC)
    complete(season_months(day), clock.time)
    todays = [game for game in season if game.date == day]
    assert make() == len(todays) > 0
    for forecast in db.scalars(select(Forecast)):
        game = db.get(Game, forecast.game_id)
        assert game.date == day
        assert (
            forecast.home_win_probability == expected[day, game.home_team_id].home_win_probability
        )


def test_no_leak(db, add_game):
    """Results of the same date can't reach the calculation, even if they are in the database."""
    games = [
        add_game(hours=-48, status="final", winner="home", home_score=110, away_score=100),
        add_game(hours=2),
    ]
    before = calculate(games[:1], games[1:])
    games[1].status, games[1].winner = "final", "home"
    games[1].home_score, games[1].away_score = 200, 50
    assert calculate(games[:1], games[1:]) == before


# When


def test_only_on_game_day(db, add_game, finish, clock, make, complete):
    complete()
    today = add_game(id="today", hours=9)
    add_game(id="tomorrow", hours=26)
    assert make() == 1
    assert set(saved(db)) == {"today"}
    finish(today, "home")
    clock.time = datetime(2026, 12, 26, 5, 0, tzinfo=UTC)  # midnight in New York
    complete(at=clock.time)
    assert make() == 1
    assert set(saved(db)) == {"today", "tomorrow"}


@pytest.mark.parametrize("status", ["scheduled", "live"])
def test_waits_for_earlier_games(db, add_game, make, complete, finish, status):
    complete()
    late = add_game(hours=-12, status=status)
    add_game(id="early", hours=2)
    add_game(id="evening", hours=9)
    assert make() == 0
    finish(late, "away")
    assert make() == 2


@pytest.mark.parametrize("status", ["postponed", "cancelled"])
def test_does_not_wait_for_games_that_are_not_played(add_game, make, complete, status):
    complete()
    add_game(hours=-12, status=status)
    add_game()
    assert make() == 1


def test_one_hour_before_tipoff_it_stops_waiting(db, add_game, clock, make, complete):
    complete()
    add_game(hours=-12, status="live")
    early = add_game(id="early", hours=2)
    add_game(id="evening", hours=9)
    clock.time = early.tipoff_at - timedelta(hours=1, seconds=1)
    assert make() == 0
    clock.time = early.tipoff_at - timedelta(hours=1)
    assert make() == 1
    assert set(saved(db)) == {"early"}  # the evening game can still wait


def test_unfinished_earlier_game_counts_for_rest_only(db, add_game, make, complete):
    complete()
    add_game(hours=-12, status="live", home_team_id="2", home_score=60, away_score=20)
    # San Antonio is still playing yesterday's game in Boston.
    game = add_game(hours=1)
    make()
    assert "San Antonio Spurs also played the day before." in saved(db)[game.id][1]


def test_app_was_off_until_after_tipoff(db, add_game, clock, make, complete):
    complete()
    game = add_game()
    clock.time = game.tipoff_at
    assert make() == 0
    game.status = "live"
    db.commit()
    assert make() == 0
    assert saved(db) == {}
    assert "none is added later" in explain(db, clock.now())[0]


@pytest.mark.parametrize("status", ["live", "final", "postponed", "cancelled"])
def test_only_scheduled_games(add_game, make, complete, status):
    complete()
    add_game(status=status, winner="home" if status == "final" else None)
    assert make() == 0


def test_tipoff_during_the_calculation(db, add_game, clock, make, complete, monkeypatch):
    complete()
    game = add_game()

    def slow(*args):
        result = calculate(*args)
        clock.time = game.tipoff_at
        return result

    monkeypatch.setattr(forecaster, "calculate", slow)
    assert make() == 0
    assert saved(db) == {}


def test_game_changes_during_the_calculation(db, add_game, make, complete, monkeypatch):
    complete()
    game = add_game()

    def postponed_meanwhile(*args):
        result = calculate(*args)
        game.status = "postponed"
        db.commit()
        return result

    monkeypatch.setattr(forecaster, "calculate", postponed_meanwhile)
    assert make() == 0


# Once


def test_a_forecast_is_never_changed(db, add_game, finish, clock, make, complete):
    complete()
    earlier = add_game(hours=-48, status="final", winner="home", home_score=140, away_score=90)
    add_game(id="today")
    assert make() == 1
    first = saved(db)
    finish(earlier, "away")  # a corrected result
    clock.time += timedelta(hours=1)
    assert make() == 0
    assert saved(db) == first


def test_two_at_the_same_time(app, db, add_game, clock, complete, monkeypatch):
    complete()
    add_game()
    together = threading.Barrier(4)

    def wait_for_all(*args):
        result = calculate(*args)
        together.wait(10)
        return result

    monkeypatch.setattr(forecaster, "calculate", wait_for_all)

    def run(_):
        with app.state.session_factory() as session:
            return make_forecasts(session, clock)

    with ThreadPoolExecutor(4) as pool:
        assert sorted(pool.map(run, range(4))) == [0, 0, 0, 1]
    assert db.scalar(select(func.count(Forecast.game_id))) == 1


def test_postponed_game_keeps_its_forecast(db, add_game, clock, make, complete):
    complete()
    game = add_game()
    make()
    first = saved(db)
    game.status = "postponed"
    db.commit()
    assert make() == 0
    game.status, game.tipoff_at, game.date = (
        "scheduled",
        NOW + timedelta(days=3),
        date(2026, 12, 28),
    )
    db.commit()
    clock.time = NOW + timedelta(days=3, hours=-2)
    complete(at=clock.time)
    assert make() == 0
    assert saved(db) == first


# Only with a complete season


def test_missing_month(db, add_game, make, complete):
    add_game()
    complete(["202610", "202612"])
    with pytest.raises(NoForecasts, match="still to import: 2026-11"):
        make()
    complete(["202611"])
    assert make() == 1


@pytest.mark.parametrize(
    ("month", "imported_at", "complete"),
    [
        ("202611", datetime(2026, 11, 30, 20, tzinfo=UTC), False),
        ("202611", datetime(2026, 12, 1, 4, tzinfo=UTC), False),  # still November in New York
        ("202611", datetime(2026, 12, 1, 5, tzinfo=UTC), True),
        ("202612", datetime(2026, 12, 24, 20, tzinfo=UTC), False),
        ("202612", datetime(2026, 12, 25, 5, tzinfo=UTC), True),
    ],
)
def test_a_month_must_be_imported_late_enough(month, imported_at, complete):
    assert is_complete_until(month, imported_at, date(2026, 12, 25)) == complete


def test_score_that_contradicts_the_winner(add_game, make, complete):
    complete()
    add_game(hours=-48, status="final", winner="home", home_score=90, away_score=100)
    add_game()
    with pytest.raises(NoForecasts, match="disagree"):
        make()


def test_missing_history_file(tmp_path, add_game, make, complete):
    complete()
    add_game()
    for season in (2023, 2024, 2025):
        shutil.copy(season_path(season), tmp_path)
    with pytest.raises(NoForecasts, match=r"2025-26\.csv is missing"):
        make(folder=tmp_path)


def test_no_games_needs_nothing(make):
    assert make() == 0


def test_season_months():
    assert season_months(date(2026, 10, 1)) == ["202610"]
    assert season_months(date(2027, 1, 5)) == ["202610", "202611", "202612", "202701"]
    assert len(season_months(date(2027, 6, 1))) == 9
    assert season_months(date(2027, 8, 1)) == []


# In the running app


def test_reason_is_logged_once(app, add_game, clock, complete, db, caplog):
    maker = ForecastMaker(app.state.session_factory, clock)
    add_game()
    for _ in range(3):
        maker.refresh()
    assert caplog.text.count("No forecasts: this season's games are not complete") == 1
    complete()
    maker.refresh()
    assert len(saved(db)) == 1


def test_crash_is_survived(app, add_game, clock, complete, db, monkeypatch, caplog):
    caplog.set_level(logging.INFO)
    complete()
    add_game()
    maker = ForecastMaker(app.state.session_factory, clock)
    with monkeypatch.context() as patch:
        patch.setattr(forecaster, "forecast_games", lambda *_: 1 / 0)
        maker.refresh()
    assert "Making forecasts failed" in caplog.text
    maker.refresh()
    assert len(saved(db)) == 1


@pytest.mark.parametrize("history", ["there", "missing"])
def test_app_imports_the_season_and_forecasts(tmp_path, monkeypatch, clock, history):
    fake = FakeEspn()
    fake.events = [event()]
    monkeypatch.setattr("app.main.EspnClient", lambda: fake)
    monkeypatch.setattr("app.refresh.MONTH_PAUSE_SECONDS", 0.01)
    folder = season_path(2025).parent if history == "there" else tmp_path

    class FastMaker(ForecastMaker):
        def __init__(self, session_factory, clock):
            super().__init__(session_factory, clock, folder, 0.02)

    monkeypatch.setattr("app.main.ForecastMaker", FastMaker)
    app = create_app(Settings(database_path=tmp_path / "app.db"), clock)
    done = threading.Event()
    with TestClient(app) as client:
        for _ in range(100):
            with app.state.session_factory() as db:
                if db.get(Forecast, "401909097") or (
                    history == "missing" and db.get(ImportRun, month_name("202610"))
                ):
                    break
            done.wait(0.05)
        assert client.get("/api/health").status_code == 200
        with app.state.session_factory() as db:
            assert (db.get(Forecast, "401909097") is not None) == (history == "there")


# What a user sees


def test_picking_before_the_forecast_exists(
    client, make_client, db, add_game, clock, make, complete, finish
):
    """The pick comes a day early; the forecast, its reveal and the upset bonus come later."""
    other = make_client("omer")
    complete()
    for number in range(2, 30):  # the Spurs win a lot, so the Knicks are underdogs
        add_game(hours=-24 * number, status="final", winner="away", home_score=90, away_score=120)
    game = add_game(hours=30)
    assert pick(client, game, "home").json()["bot"] is None
    assert make() == 0

    clock.time = NOW + timedelta(hours=24)
    complete(at=clock.time)
    assert client.get(f"/api/games/{game.id}").json()["bot"] is None
    assert make() == 1
    bot = client.get(f"/api/games/{game.id}").json()["bot"]
    assert bot["side"] == "away"
    assert bot["home_win_probability"] < 0.4
    assert bot["reasons"][0] == "San Antonio Spurs have a much higher Sixth Man rating."
    assert other.get(f"/api/games/{game.id}").json()["bot"] is None  # no pick yet
    clock.time = game.tipoff_at
    assert other.get(f"/api/games/{game.id}").json()["bot"] == bot

    finish(game, "home")
    points = client.get(f"/api/games/{game.id}").json()["pick"]["points"]
    assert points == {"base": 10, "upset": 5, "heat_check": 0, "total": 15}


# The command that explains


def test_explain(db, add_game, clock, make, complete):
    assert explain(db, clock.now())[0].startswith("No games on 2026-12-25")
    game = add_game()
    assert "still to import" in explain(db, clock.now())[0]
    complete()
    line = explain(db, clock.now())[0]
    assert line.startswith("San Antonio Spurs at New York Knicks: ready")
    assert saved(db) == {}  # it only explains
    late = add_game(hours=-12, status="live")
    assert "waiting for 1 unfinished" in explain(db, clock.now())[0]
    db.delete(late)
    game.status = "postponed"
    db.commit()
    assert "the game is postponed" in explain(db, clock.now())[0]
    game.status = "scheduled"
    db.commit()
    make()
    db.expire_all()
    assert "forecast made at 2026-12-25 10:00 New York time" in explain(db, clock.now())[0]


def test_command(tmp_path, monkeypatch, capsys):
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "empty.db"))
    assert forecaster.main() == 0
    assert "No games on" in capsys.readouterr().out
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "sample.db"))
    from app import sample

    sample.main()
    forecaster.main()
    assert "sample data" in capsys.readouterr().out


def test_history_files_are_where_the_forecaster_looks():
    assert Path(season_path(2026)).exists()
