from datetime import UTC, date, datetime, timedelta

import pytest
from sqlalchemy import func, select

from app import sample
from app.clock import EASTERN
from app.espn import EspnError
from app.espn.scoreboard import import_games
from app.models import Forecast, Game, Injury
from app.sample import SampleError, load_sample, read_demo
from tests.conftest import ContractClient
from tests.test_espn import answers


def test_games_are_around_today(db, clock):
    load_sample(db, clock)
    today = date(2026, 12, 25)
    days = {
        (day - today).days: statuses
        for day, statuses in db.execute(
            select(Game.date, func.group_concat(Game.status.distinct())).group_by(Game.date)
        )
    }
    assert days == {
        -3: "final", -2: "final", -1: "final", 0: "scheduled", 1: "scheduled", 2: "scheduled",
    }  # fmt: skip


@pytest.mark.parametrize("hour", range(0, 24, 3))
def test_there_is_always_something_to_pick(client, app, clock, db, hour):
    clock.time = datetime(2026, 12, 25, hour, 59, tzinfo=UTC)
    load_sample(db, clock)
    tomorrow = clock.time.astimezone(EASTERN).date() + timedelta(days=1)
    games = client.get("/api/games", params={"date": str(tomorrow)}).json()["games"]
    assert len(games) == 8
    for game in games:
        response = client.post(f"/api/games/{game['id']}/pick", json={"side": "home"})
        assert response.status_code == 201


def test_real_records(client, db, clock):
    load_sample(db, clock)
    knicks = client.get("/api/games").json()["games"][0]["home"]
    assert knicks["abbreviation"] == "NY"
    assert (knicks["wins"], knicks["losses"]) == (15, 15)


def test_local_time_survives_a_clock_change():
    before, after = date(2026, 10, 31), date(2026, 11, 1)  # clocks change on Nov 1
    times = [
        [game.tipoff_at.astimezone(EASTERN).time() for game in read_demo(day)]
        for day in (before, after)
    ]
    assert times[0] == times[1]


def test_loading_again_the_next_day_keeps_picks(client, app, clock, db):
    load_sample(db, clock)
    game_id = client.get("/api/games").json()["games"][0]["id"]
    client.post(f"/api/games/{game_id}/pick", json={"side": "away"})
    count = db.scalar(select(func.count(Game.id)))
    clock.time += timedelta(days=1)
    load_sample(db, clock)
    assert db.scalar(select(func.count(Game.id))) == count
    game = client.get(f"/api/games/{game_id}").json()
    assert (game["date"], game["pick"]["side"]) == ("2026-12-26", "away")


def test_real_games_are_never_mixed_with_the_sample(db, clock, add_game):
    add_game()
    with pytest.raises(SampleError):
        load_sample(db, clock)


def test_no_espn_import_into_the_sample(db, clock):
    load_sample(db, clock)
    client, requests = answers()
    with pytest.raises(EspnError, match="sample data"):
        import_games(db, client, "20261225")
    assert requests == []


def test_command(tmp_path, monkeypatch, capsys):
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "demo.db"))
    assert sample.main() == 0
    assert "Loaded 53 games" in capsys.readouterr().out


def test_setting(settings, clock):
    from dataclasses import replace

    from app.main import create_app

    with ContractClient(create_app(replace(settings, sample_data=True), clock)) as client:
        body = {"username": "dana", "password": "only-a-test-password"}
        client.post("/api/auth/register", json=body)
        assert len(client.get("/api/games").json()["games"]) == 5


def test_team_pages_work_offline(client, db, clock):
    load_sample(db, clock)
    teams = client.get("/api/teams").json()
    assert len(teams) == 30
    statuses = set()
    for team in teams:
        page = client.get(f"/api/teams/{team['id']}").json()
        assert len(page["players"]) >= 13
        assert page["players"][0]["averages"]["points"] > 10
        assert page["wins"] + page["losses"] >= 25
        assert page["stats_updated_at"] == page["injuries_updated_at"] == "2026-12-25T15:00:00Z"
        statuses |= {player["availability"]["status"] for player in page["players"]}
    assert statuses == {"available", "questionable", "out"}


def test_injuries_look_current(db, clock):
    clock.time = datetime(2027, 1, 18, 15, 0, tzinfo=UTC)  # 24 days after Christmas
    load_sample(db, clock)
    wiggins = db.get(Injury, "4397183")
    assert wiggins.expected_return == date(2027, 2, 3)  # was January 10
    assert wiggins.updated_at == datetime(2027, 1, 12, 21, 43, tzinfo=UTC)  # was December 19
    newest = db.scalar(select(func.max(Injury.updated_at)))
    assert timedelta() < clock.time - newest < timedelta(days=2)


@pytest.mark.parametrize("sample_data", [True, False])
def test_database_from_turn_1_still_starts(settings, clock, sample_data):
    from dataclasses import replace

    from app.database import Base, make_engine, make_session_factory
    from app.main import create_app
    from app.models import Meta, Team, User

    engine = make_engine(settings.database_path)
    old = ("users", "login_sessions", "teams", "games", "forecasts", "picks", "meta")
    Base.metadata.create_all(engine, tables=[Base.metadata.tables[name] for name in old])
    with make_session_factory(engine)() as db:
        db.add(User(username="omer", password_hash="x", created_at=clock.now()))
        db.add(Team(id="18", abbreviation="NY", name="New York Knicks"))
        if sample_data:
            db.add(Meta(key="sample_data", value="true"))
        db.commit()
    engine.dispose()

    app = create_app(replace(settings, sample_data=sample_data), clock)
    with ContractClient(app) as client:
        body = {"username": "omer", "password": "only-a-test-password"}
        assert client.post("/api/auth/register", json=body).status_code == 409
        client.post("/api/auth/register", json={**body, "username": "dana"})
        assert len(client.get("/api/teams").json()) == 30
        assert bool(client.get("/api/teams/18").json()["players"]) == sample_data


def test_every_sample_game_has_a_forecast(db, clock):
    load_sample(db, clock)
    games = list(db.scalars(select(Game)))
    assert len(games) == 53
    for game in games:
        assert 0 < game.forecast.home_win_probability < 1
        assert 2 <= len(game.forecast.reasons) <= 3
        assert game.forecast.created_at < game.tipoff_at


def test_sample_forecast_is_hidden_until_the_pick(client, db, clock):
    load_sample(db, clock)
    game_id = client.get("/api/games").json()["games"][0]["id"]
    assert client.get(f"/api/games/{game_id}").json()["bot"] is None
    picked = client.post(f"/api/games/{game_id}/pick", json={"side": "home"}).json()
    assert picked["bot"]["side"] == "away"


def test_forecasts_are_added_to_an_old_sample_but_never_changed(db, clock):
    load_sample(db, clock)
    ids = sorted(db.scalars(select(Forecast.game_id)))
    db.delete(db.get(Forecast, ids[0]))
    db.get(Forecast, ids[1]).home_win_probability = 0.123
    db.commit()
    load_sample(db, clock)
    assert sorted(db.scalars(select(Forecast.game_id))) == ids
    assert db.get(Forecast, ids[1]).home_win_probability == 0.123
