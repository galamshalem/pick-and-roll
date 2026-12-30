"""Pages that stay for players on no roster."""

import sqlite3
from contextlib import closing
from datetime import date, timedelta

import pytest

from app.backup import check, make_backup
from app.espn.client import EspnError, UnusableAnswer
from app.espn.saving import mark_done, roster_name
from app.former_players import add_missing, import_status, save_status
from app.main import create_app
from app.models import FormerPlayer, GameDetails, PlayerCareer, PlayerMove
from app.nba import TEAM_IDS
from app.players import _ended
from app.refresh import TotalsRefresher
from app.sample import load_sample
from app.schemas import CareerTeam
from tests.conftest import NOW, ContractClient
from tests.test_all_time import run
from tests.test_players import (
    DURANT,
    LEBRON,
    PORZINGIS,
    ROOKIE,
    answers,
    espn,  # noqa: F401
    on_roster,  # noqa: F401
    visit,
)
from tests.test_recap import HOME, add_final, recap, summary  # noqa: F401
from tests.test_recap import espn as games_espn  # noqa: F401
from tests.test_teams import athlete, load, roster  # noqa: F401

PHILADELPHIA, MIAMI = "20", "14"
WESTBROOK, PAUL, LOWRY = "3468", "2779", "3012"
HOUR, DAY = timedelta(hours=1), timedelta(days=1)


def answer(player_id=LEBRON, status="Free Agent", **changes):
    return {
        "athlete": {
            "id": player_id,
            "displayName": "New Name",
            "jersey": "99",
            "position": {"abbreviation": "C"},
            "status": {"id": "9", "name": status, "type": "?"},
            **changes,
        }
    }


def listed(client):
    return {player["id"]: player for player in client.get("/api/players").json()}


def statuses(client):
    return {id_: (its["roster_status"], its["team_id"]) for id_, its in listed(client).items()}


def former(db, player_id=LEBRON):
    return db.get(FormerPlayer, player_id, populate_existing=True)


@pytest.fixture
def left(load):  # noqa: F811
    """LeBron James was on Philadelphia's roster, and is on none now."""

    def leave(now=NOW):
        load([roster(PHILADELPHIA, athlete(LEBRON, jersey="6"), athlete("7"))], now=now - HOUR)
        load([roster(PHILADELPHIA, athlete("7"))], now=now)

    return leave


@pytest.fixture
def all_read(db):
    def read(now=NOW, *without):
        for team_id in TEAM_IDS - set(without):
            mark_done(db, roster_name(team_id), now)
        db.commit()

    return read


# Leaving and coming back


def test_he_keeps_his_page(client, db, left, espn):  # noqa: F811
    left()
    assert statuses(client) == {LEBRON: ("no_team", None), "7": ("on_team", PHILADELPHIA)}
    assert (former(db).left_at, former(db).checked_at) == (NOW, None)
    page = visit(client)
    assert (page["roster_status"], page["team"], page["availability"]) == ("no_team", None, None)
    assert (page["name"], page["jersey"], page["position"]) == ("Test Player", "6", "G")
    assert page["nicknames"][0] == "King James"
    assert page["all_time"][0]["rank"] == 1
    assert "All-Star" in [award["name"] for award in page["career"]["awards"]]
    assert page["career_updated_at"]


def test_without_a_career(client, left, espn):  # noqa: F811
    left()
    espn.broken = {"stats"}
    page = visit(client)
    assert (page["name"], page["roster_status"], page["career"]) == ("Test Player", "no_team", None)


@pytest.mark.parametrize("team_id", [PHILADELPHIA, MIAMI])
def test_back_on_a_roster(client, db, left, load, team_id):  # noqa: F811
    left()
    save_status(db, LEBRON, answer(status="Inactive"), NOW)
    load([roster(team_id, athlete(LEBRON))])
    assert statuses(client)[LEBRON] == ("on_team", team_id)
    assert former(db) is None


def test_a_trade_leaves_nobody_behind(client, db, load):  # noqa: F811
    """The new team's roster is read first."""
    load([roster(PHILADELPHIA, athlete(LEBRON), athlete("7")), roster(MIAMI, athlete("8"))])
    load([roster(MIAMI, athlete("8"), athlete(LEBRON)), roster(PHILADELPHIA, athlete("7"))])
    assert statuses(client)[LEBRON] == ("on_team", MIAMI)
    assert former(db) is None


def test_a_roster_has_the_last_word(client, db, left, load):  # noqa: F811
    left()
    load([roster(MIAMI, athlete(LEBRON))])
    db.add(FormerPlayer(id=LEBRON, name="Old", status="retired"))
    db.commit()
    assert [player["id"] for player in client.get("/api/players").json()].count(LEBRON) == 1
    assert statuses(client)[LEBRON] == ("on_team", MIAMI)
    assert visit(client)["roster_status"] == "on_team"
    save_status(db, LEBRON, answer(status="Free Agent"), NOW)
    assert former(db).status == "retired"


def test_it_is_saved_with_the_roster_or_not_at_all(client, db, load, monkeypatch):  # noqa: F811
    load([roster(PHILADELPHIA, athlete(LEBRON), athlete("7"))])

    def fail(*_):
        raise EspnError("no")

    monkeypatch.setattr("app.espn.teams.settle", fail)
    with pytest.raises(EspnError):
        load([roster(PHILADELPHIA, athlete("7"))])
    db.rollback()
    assert former(db) is None
    assert statuses(client)[LEBRON] == ("on_team", PHILADELPHIA)


def test_the_list_is_in_the_order_of_names(client, db, load):  # noqa: F811
    load([roster(PHILADELPHIA, athlete("1", "Bo"), athlete("5", "Di"))])
    for id_, name in (("9", "Al"), ("3", "Bo"), ("4", "Cy")):
        db.add(FormerPlayer(id=id_, name=name, status="no_team"))
    db.commit()
    found = client.get("/api/players").json()
    assert [player["id"] for player in found] == ["9", "1", "3", "4", "5"]


def test_a_recap_links_to_him(client, db, add_final, games_espn):  # noqa: F811
    from app.espn.summaries import import_details

    add_final()
    import_details(db, games_espn, "g", "g", NOW)

    def has_page():
        details = recap(client)["games"][0]["details"]
        return details["home_best"]["player"]["has_page"]

    best = recap(client)["games"][0]["details"]["home_best"]["player"]["id"]
    assert has_page() is False
    db.add(FormerPlayer(id=best, name="?", status="retired"))
    db.commit()
    assert has_page() is True


# Those who were gone before


def played_in(db, add_final, game_id="g", **players):  # noqa: F811
    add_final(game_id, NOW - 2 * DAY - (HOUR if game_id == "older" else 0 * HOUR))
    db.add(
        GameDetails(
            game_id=game_id,
            read_at=NOW,
            has_report=True,
            home_score=100,
            away_score=80,
            periods=[],
            home_best={},
            away_best={},
            events=[],
            players={
                id_.strip("p"): {"name": name, "side": "home"} for id_, name in players.items()
            },
        )
    )
    db.commit()


def test_everybody_who_is_missing(client, db, add_final, load, all_read):  # noqa: F811
    load([roster(PHILADELPHIA, athlete(LEBRON), athlete("50"))])
    played_in(db, add_final, p50="On Team", p51="Waived Man", p52="New Name")
    played_in(db, add_final, "older", p52="Old Name")
    add_final("last", NOW - 300 * DAY, season=2026)
    db.add(
        PlayerMove(
            player_id="53", name="Moved Man", position="F", from_team_id=MIAMI,
            last_seen_at=NOW - DAY, left_at=NOW - HOUR,
        )
    )  # fmt: skip
    db.commit()
    all_read()
    assert add_missing(db, NOW)
    db.commit()
    found = listed(client)
    assert (found["50"]["roster_status"], found[LEBRON]["roster_status"]) == ("on_team", "on_team")
    assert found["51"]["name"] == "Waived Man"
    assert found["52"]["name"] == "New Name"
    assert (found["53"]["name"], found["53"]["position"]) == ("Moved Man", "F")
    assert former(db, "53").left_at == NOW - HOUR
    assert (former(db), former(db, "50")) == (None, None)
    # Of both of our lists, of the leaders only, and of the All-Stars only.
    names = {WESTBROOK: "Russell Westbrook", "2990984": "Buddy Hield", "6583": "Anthony Davis"}
    for player_id, name in names.items():
        assert (found[player_id]["name"], found[player_id]["roster_status"]) == (name, "no_team")
    assert visit(client, "51")["roster_status"] == "no_team"


def test_only_players_of_this_season(client, db, add_final, all_read):  # noqa: F811
    played_in(db, add_final, p51="Waived Man")
    all_read()
    add_missing(db, NOW + 200 * DAY)  # nothing was read for so long
    all_read(NOW + 330 * DAY)
    assert add_missing(db, NOW + 330 * DAY)
    db.commit()
    assert "51" not in listed(client)
    assert WESTBROOK in listed(client)


def test_repeating_it_changes_nothing(client, db, left, all_read):
    left()
    save_status(db, LEBRON, answer(status="Inactive"), NOW)
    all_read()
    add_missing(db, NOW)
    db.commit()
    before = client.get("/api/players").json()
    assert statuses(client)[LEBRON] == ("retired", None)
    add_missing(db, NOW)
    db.commit()
    assert client.get("/api/players").json() == before
    assert former(db).left_at == NOW


def test_not_before_all_rosters_are_read(client, db, all_read):
    assert add_missing(db, NOW) is False
    all_read(NOW, MIAMI)
    assert add_missing(db, NOW) is False
    all_read(NOW - DAY)
    assert add_missing(db, NOW) is False  # the app was off: they can be on a team by now
    assert client.get("/api/players").json() == []
    all_read(NOW)
    assert add_missing(db, NOW) is True


# Retired or not


@pytest.mark.parametrize(
    ("status", "expected"),
    [("Inactive", "retired"), ("Free Agent", "no_team"), ("Active", "no_team"), ("?", "no_team")],
)
def test_only_inactive_is_retired(client, db, left, status, expected):
    left()
    save_status(db, LEBRON, answer(status=status), NOW)
    db.commit()
    page = listed(client)[LEBRON]
    assert (page["roster_status"], page["team_id"]) == (expected, None)
    assert (page["name"], page["jersey"], page["position"]) == ("New Name", "6", "G")
    save_status(db, LEBRON, answer(), NOW)  # a comeback
    db.commit()
    assert listed(client)[LEBRON]["roster_status"] == "no_team"


def test_number_and_position_if_we_had_none(client, db):
    db.add(FormerPlayer(id=LEBRON, name="?", status="no_team"))
    save_status(db, LEBRON, answer(), NOW)
    db.commit()
    assert (listed(client)[LEBRON]["jersey"], listed(client)[LEBRON]["position"]) == ("99", "C")


@pytest.mark.parametrize(
    "bad", [{}, {"athlete": None}, answer("1"), answer(status=None) | {"athlete": {"id": LEBRON}}]
)
def test_an_unreadable_answer_keeps_the_status(db, left, bad):
    left()
    save_status(db, LEBRON, answer(status="Inactive"), NOW)
    db.commit()
    with pytest.raises(UnusableAnswer):
        save_status(db, LEBRON, bad, NOW + DAY)
    assert (former(db).status, former(db).checked_at) == ("retired", NOW)


def test_a_visit_brings_the_status(client, db, left, espn, monkeypatch):  # noqa: F811
    left()
    raw = answers(LEBRON)
    raw["athlete"]["athlete"]["status"] = {"name": "Inactive"}
    monkeypatch.setattr("tests.test_players.answers", lambda _player_id: raw)
    page = visit(client)
    assert page["roster_status"] == "retired"
    assert former(db).checked_at == NOW
    assert len(espn.requests) == 4  # and none more


def test_inactive_on_a_roster_changes_nothing(client, espn, on_roster, monkeypatch, caplog):  # noqa: F811
    on_roster(LEBRON)
    assert visit(client)["career"]  # ESPN's answer here has no status, and nobody complains
    assert "status" not in caplog.text
    raw = answers(LEBRON)
    raw["athlete"]["athlete"]["status"] = {"name": "Inactive"}
    monkeypatch.setattr("tests.test_players.answers", lambda _player_id: raw)
    assert visit(client)["roster_status"] == "on_team"


# The career of a player without a team


def last_period(page):
    team = page["career"]["teams"][0]
    return team["name"], [(period["from"], period["to"]) for period in team["periods"]]


def test_no_team_until_now(client, db, left, load, espn, clock):  # noqa: F811
    left()
    assert last_period(visit(client)) == ("Philadelphia 76ers", [(2026, 2026)])
    saved = db.get(PlayerCareer, LEBRON).career
    assert saved["teams"][0]["periods"][0]["to"] is None
    # Undone when he signs, also for the saved career.
    espn.take()
    load([roster(PHILADELPHIA, athlete(LEBRON))])
    assert last_period(visit(client)) == ("Philadelphia 76ers", [(2026, None)])
    assert espn.requests == []


@pytest.mark.parametrize(
    ("start", "end", "last_season", "today", "expected"),
    [
        (2023, None, 2027, date(2026, 12, 30), 2026),  # left during the season
        (2023, None, 2027, date(2027, 3, 1), 2026),
        (2023, 2027, 2027, date(2026, 12, 30), 2026),  # ESPN wrote the end of the season
        (2023, None, 2027, date(2027, 8, 1), 2027),  # left after it
        (2023, None, 2026, date(2026, 12, 30), 2026),
        (2023, None, 2025, date(2026, 12, 30), 2025),
        (2026, None, 2025, date(2026, 12, 30), 2026),  # missed a season
        (2026, None, None, date(2026, 12, 30), 2026),
    ],
)
def test_the_last_year(start, end, last_season, today, expected):
    periods = [{"from": start, "to": end}, {"from": 2014, "to": 2018}]
    team = CareerTeam.model_validate({"name": "?", "logo_url": None, "periods": periods})
    found = [(period.from_, period.to) for period in _ended(team, last_season, today).periods]
    assert found == [(start, expected), (2014, 2018)]


def test_a_player_who_never_played(client, load, espn):  # noqa: F811
    load([roster(PHILADELPHIA, athlete(ROOKIE), athlete("7"))])
    load([roster(PHILADELPHIA, athlete("7"))])
    assert visit(client, ROOKIE)["career"]["seasons_played"] == 0


# In the background


class StatusEspn:
    def __init__(self):
        self.requests = []
        self.broken = set()
        self.status = "Inactive"

    def player(self, player_id):
        self.requests.append(player_id)
        if player_id in self.broken or "all" in self.broken:
            raise EspnError("down")
        return answer(player_id, self.status)

    def player_stats(self, player_id, _season_type):
        self.requests.append(f"totals of {player_id}")
        raise EspnError("down")


@pytest.fixture
def source():
    return StatusEspn()


@pytest.fixture
def refresher(app, source, clock):
    return TotalsRefresher(app.state.session_factory, source, clock, 10, 30)


@pytest.fixture
def add(db):
    def add(*player_ids, **facts):
        for id_ in player_ids:
            db.add(FormerPlayer(id=id_, name="?", **{"status": "no_team", **facts}))
        db.commit()

    return add


def test_once_and_then_every_week(app, db, refresher, source, clock, add):
    add("8", "9")
    assert run(refresher, source) == ["8", "9"]
    assert former(db, "8").status == "retired"
    assert run(refresher, source) == []
    clock.time += 7 * DAY - HOUR
    again = TotalsRefresher(app.state.session_factory, source, clock, 10, 30)
    assert run(again, source) == []
    clock.time += HOUR
    source.status = "Free Agent"
    assert run(again, source) == ["8", "9"]
    assert former(db, "8").status == "no_team"


def test_a_player_between_two_rosters_is_not_asked_for(refresher, source, clock, add):
    add("8", left_at=clock.time)
    clock.time += 2 * HOUR - timedelta(minutes=1)
    assert run(refresher, source) == []
    clock.time += timedelta(minutes=1)
    assert run(refresher, source) == ["8"]


def test_a_check_in_the_future_is_repeated(refresher, source, add):
    add("8", checked_at=NOW + DAY)
    assert run(refresher, source) == ["8"]


def test_nobody_on_a_roster_is_asked_for(refresher, source, add, on_roster):  # noqa: F811
    on_roster(PORZINGIS)
    add(PORZINGIS)
    assert run(refresher, source) == []


def test_the_daily_totals_go_first_and_only_for_rosters(refresher, source, add, on_roster):  # noqa: F811
    add(WESTBROOK)
    on_roster(DURANT)
    assert run(refresher, source) == [f"totals of {DURANT}", WESTBROOK]


def test_a_broken_one_backs_off_alone(refresher, source, clock, add):
    add("7", "8", "9")
    source.broken = {"7"}
    assert run(refresher, source) == ["7", "8", "9"]
    assert run(refresher, source) == []
    clock.time += timedelta(minutes=1)
    assert run(refresher, source) == ["7"]
    clock.time += timedelta(minutes=1)
    assert run(refresher, source) == []


def test_all_wait_when_espn_is_down(refresher, source, add):
    add(*(str(number) for number in range(100, 120)))
    source.broken = {"all"}
    assert len(run(refresher, source)) == 2


def test_it_looks_for_those_who_were_gone_before(client, refresher, source, all_read, clock, add):
    run(refresher, source)
    assert listed(client) == {}
    all_read()
    asked = run(refresher, source)  # at once, now that all rosters are there
    assert WESTBROOK in asked
    assert statuses(client)[PAUL] == ("retired", None)


def test_it_looks_again_every_hour(client, db, refresher, source, all_read, clock, add_final):  # noqa: F811
    all_read()
    run(refresher, source)
    played_in(db, add_final, p51="Waived Man")
    run(refresher, source)
    assert "51" not in listed(client)
    clock.time += HOUR
    run(refresher, source)
    assert "51" in listed(client)


def test_sample_data_asks_nothing(client, db, clock, source):
    load_sample(db, clock)
    with pytest.raises(EspnError, match="sample"):
        import_status(db, source, LOWRY, NOW)
    db.delete(former(db, LOWRY))
    db.commit()
    before = len(listed(client))
    assert add_missing(db, clock.now())
    db.commit()
    assert (len(listed(client)), source.requests) == (before, [])


# The sample, and older databases


def test_the_sample(client, db, clock, espn):  # noqa: F811
    load_sample(db, clock)
    load_sample(db, clock)
    found = {id_: its for id_, its in listed(client).items() if its["team_id"] is None}
    assert {(its["name"], its["roster_status"]) for its in found.values()} == {
        ("Russell Westbrook", "no_team"),
        ("Chris Paul", "no_team"),
        ("Kyle Lowry", "retired"),
    }
    page = visit(client, WESTBROOK)
    assert page["all_time"] == [{"stat": "assists", "rank": 5, "total": 10351}]
    assert last_period(page) == ("Sacramento Kings", [(2025, 2026)])
    assert last_period(visit(client, LOWRY))[1] == [(2023, 2026)]
    assert visit(client, PAUL)["career"] is None
    assert espn.requests == []


def test_a_database_from_before(app, client, db, settings, clock, on_roster):  # noqa: F811
    on_roster(LEBRON)
    db.close()
    app.state.engine.dispose()
    with closing(sqlite3.connect(settings.database_path)) as connection:
        connection.execute("DROP TABLE former_players")
        connection.commit()
        before = connection.execute("SELECT * FROM roster_players").fetchall()
    check(make_backup(settings.database_path, NOW))
    with ContractClient(create_app(settings, clock)) as restarted:
        restarted.cookies.update(client.cookies)
        assert statuses(restarted) == {LEBRON: ("on_team", PHILADELPHIA)}
        with closing(sqlite3.connect(settings.database_path)) as connection:
            assert connection.execute("SELECT * FROM roster_players").fetchall() == before


def test_a_backup_keeps_them(app, db, left, settings):
    left()
    made = make_backup(settings.database_path, NOW)
    check(made)
    with closing(sqlite3.connect(made)) as connection:
        assert connection.execute("SELECT id FROM former_players").fetchall() == [(LEBRON,)]
