from datetime import UTC, date, datetime, timedelta

import pytest
from sqlalchemy import func, select

from app import sample
from app.clock import EASTERN
from app.espn import EspnError
from app.espn.scoreboard import import_games
from app.models import Forecast, Game, Injury, Pick
from app.sample import SampleError, load_sample, read_demo
from tests.conftest import ContractClient, account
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


def test_schedule(client, db, clock):
    def known(*days):
        answers = [client.get("/api/games", params={"date": f"2026-12-{day}"}) for day in days]
        return [answer.json()["has_schedule"] for answer in answers]

    load_sample(db, clock)
    assert known(21, 22, 25, 27, 28) == [False, True, True, True, False]
    clock.time += timedelta(days=5)  # the app still runs, and its newest game is 3 days old
    assert known(29, 30, 31) == [False, True, False]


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
        import_games(db, client, "20261225", clock)
    assert requests == []


def test_command(tmp_path, monkeypatch, capsys):
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "demo.db"))
    assert sample.main() == 0
    assert "Loaded 53 games" in capsys.readouterr().out


def test_setting(settings, clock):
    from dataclasses import replace

    from app.main import create_app

    with ContractClient(create_app(replace(settings, sample_data=True), clock)) as client:
        client.post("/api/auth/register", json=account("dana"))
        assert len(client.get("/api/games").json()["games"]) == 5


def test_health_tells_what_the_database_holds(settings, clock):
    from dataclasses import replace

    from app.main import create_app

    def sample_data(asked):
        with ContractClient(create_app(replace(settings, sample_data=asked), clock)) as client:
            return client.get("/api/health").json()["sample_data"]

    assert sample_data(False) is False
    assert sample_data(True) is True
    assert sample_data(False) is True  # the same file, started without SAMPLE_DATA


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
        assert client.post("/api/auth/register", json=account("omer")).status_code == 409
        client.post("/api/auth/register", json=account("dana"))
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


@pytest.fixture
def command(settings, monkeypatch, capsys):
    """Run the command on the database of the running test app, and give back its output."""
    monkeypatch.setenv("DATABASE_PATH", str(settings.database_path))

    def run(*arguments):
        try:
            code = sample.main([str(argument) for argument in arguments])
        except SystemExit as error:  # wrong arguments
            code = error.code
        output = capsys.readouterr()
        return code, output.out + output.err

    return run


def rows(db, model):
    db.rollback()
    return sorted(tuple(row) for row in db.execute(select(*model.__table__.columns)))


def pick(client, game_id, side):
    return client.post(f"/api/games/{game_id}/pick", json={"side": side})


def test_from_pick_to_points(client, db, clock, command):
    load_sample(db, clock)
    # The bot gives these home teams 40-60%, so neither side is an upset.
    even = Forecast.home_win_probability.between(0.41, 0.59)
    query = select(Game).join(Forecast).where(Game.status == "scheduled", even)
    right, wrong = (game.id for game in db.scalars(query.order_by(Game.tipoff_at).limit(2)))
    assert pick(client, right, "away").status_code == 201
    assert pick(client, wrong, "away").status_code == 201
    before = client.get(f"/api/games/{right}").json()

    code, output = command("start", right, 51, 48)
    assert (code, "is live" in output) == (0, True)
    live = client.get(f"/api/games/{right}").json()
    changed = {"status": "live", "picks_open": False, "revealed": True}
    assert live == {**before, **changed, "away_score": 51, "home_score": 48}
    assert live["pick"]["result"] == "pending"

    assert command("finish", right, 112, 104)[0] == 0
    assert command("finish", wrong, 90, 91)[0] == 0  # straight from scheduled
    final = client.get(f"/api/games/{right}").json()
    assert (final["status"], final["winner"]) == ("final", "away")
    assert (final["away_score"], final["home_score"]) == (112, 104)
    assert final["pick"]["result"] == "correct"
    assert final["pick"]["points"] == {"base": 10, "upset": 0, "heat_check": 0, "total": 10}
    assert (final["date"], final["tipoff_at"]) == (before["date"], before["tipoff_at"])
    lost = client.get(f"/api/games/{wrong}").json()
    assert (lost["winner"], lost["pick"]["result"]) == ("home", "wrong")
    assert lost["pick"]["points"]["total"] == 0


def test_upset_points_after_finish(client, add_game, db, clock, command):
    load_sample(db, clock)
    game = add_game(forecast=0.39)
    pick(client, game.id, "home")
    command("finish", game.id, 99, 100)
    points = client.get(f"/api/games/{game.id}").json()["pick"]["points"]
    assert points == {"base": 10, "upset": 5, "heat_check": 0, "total": 15}


def test_no_pick_after_start(client, db, clock, command):
    load_sample(db, clock)
    game_id = client.get("/api/games").json()["games"][0]["id"]
    command("start", game_id, 0, 0)
    response = pick(client, game_id, "home")
    assert (response.status_code, response.json()["code"]) == (409, "game_locked")


def test_only_the_result_changes(client, db, clock, command):
    load_sample(db, clock)
    game_id = client.get("/api/games").json()["games"][0]["id"]
    pick(client, game_id, "home")
    others = rows(db, Pick), rows(db, Forecast)
    names = [column.name for column in Game.__table__.columns]
    before = {row[0]: row for row in rows(db, Game)}
    command("start", game_id, 1, 2)
    command("finish", game_id, 3, 4)
    after = {row[0]: row for row in rows(db, Game)}
    changed = {
        (id_, name)
        for id_, row in after.items()
        for name, old, new in zip(names, before[id_], row, strict=True)
        if old != new
    }
    fields = ("status", "home_score", "away_score", "winner", "revealed")
    assert changed == {(game_id, field) for field in fields}
    assert (rows(db, Pick), rows(db, Forecast)) == others


@pytest.mark.parametrize("action", ["start", "finish"])
@pytest.mark.parametrize(
    ("game_id", "away", "home", "message"),
    [
        ("nope", 1, 2, "There is no game nope"),
        ("over", 1, 2, "over is final"),
        ("off", 1, 2, "off is cancelled"),
        ("later", 1, 2, "later is postponed"),
        ("open", -1, 2, "'-1' is not a score"),
        ("open", 1, "two", "'two' is not a score"),
        ("open", 1, 2.5, "'2.5' is not a score"),
        ("open", 1, "", "'' is not a score"),
        ("open", 1, 1000, "'1000' is not a score"),
    ],
)
def test_refused(add_game, db, clock, command, action, game_id, away, home, message):
    load_sample(db, clock)
    add_game(id="open")
    add_game(id="over", status="final", winner="home", home_score=2, away_score=1)
    add_game(id="off", status="cancelled")
    add_game(id="later", status="postponed")
    before = rows(db, Game)
    code, output = command(action, game_id, away, home)
    assert code != 0
    assert message in output
    assert rows(db, Game) == before


def test_no_tie(add_game, db, clock, command):
    load_sample(db, clock)
    add_game(id="open")
    before = rows(db, Game)
    code, output = command("finish", "open", 100, 100)
    assert (code, "tie" in output) == (1, True)
    assert rows(db, Game) == before


@pytest.mark.parametrize("arguments", [("end", "1", 1, 2), ("start", "1"), ("finish", "1", 1)])
def test_wrong_arguments(command, arguments):
    assert command(*arguments)[0] == 2


@pytest.mark.parametrize("action", ["start", "finish"])
def test_real_games_are_never_changed(add_game, db, command, action):
    add_game(id="real")
    before = rows(db, Game)
    code, output = command(action, "real", 1, 2)
    assert (code, "not a sample database" in output) == (1, True)
    assert rows(db, Game) == before


@pytest.mark.parametrize("content", [None, b"", b"This is not a database"])
def test_other_files_are_left_alone(tmp_path, monkeypatch, command, content):
    folder = tmp_path / "other"
    path = folder / "wrong.db"
    if content is not None:
        folder.mkdir()
        path.write_bytes(content)
    monkeypatch.setenv("DATABASE_PATH", str(path))
    code, output = command("finish", "1", 1, 2)
    assert (code, "not a sample database" in output) == (1, True)
    if content is None:
        assert not folder.exists()
    else:
        assert [(file.name, file.read_bytes()) for file in folder.iterdir()] == [
            ("wrong.db", content)
        ]


def test_loading_again_resets_a_finished_game(client, db, clock, command):
    load_sample(db, clock)
    before = client.get("/api/games").json()["games"][0]
    picked = pick(client, before["id"], "home").json()
    command("finish", before["id"], 90, 100)
    assert client.get(f"/api/games/{before['id']}").json()["pick"]["result"] == "correct"
    load_sample(db, clock)
    assert client.get(f"/api/games/{before['id']}").json() == picked
