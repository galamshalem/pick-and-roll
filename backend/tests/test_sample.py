from datetime import UTC, date, datetime, timedelta

import pytest
from sqlalchemy import func, select

from app import sample
from app.clock import EASTERN
from app.espn import EspnError, import_games
from app.models import Game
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
