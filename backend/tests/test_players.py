"""Player pages. The files in data/sample/players/ are trimmed real answers of ESPN."""

import copy
import json
import re
import sqlite3
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import timedelta

import httpx2 as httpx
import pytest
from sqlalchemy import event

from app import careers
from app.champions import CHAMPIONS
from app.espn import EspnClient, EspnError
from app.espn.players import parse_career
from app.main import create_app
from app.models import PlayerCareer
from app.nba import TEAM_IDS
from app.sample import PLAYERS_DIR, load_sample
from tests.conftest import NOW, NOW_TEXT, ContractClient
from tests.test_games import logo
from tests.test_teams import athlete, injuries, injury, load, roster  # noqa: F401

LEBRON, POPE, PORZINGIS, DURANT = "1966", "2581018", "3102531", "3202"
SIMMONS, HARDEN, WEMBANYAMA, ROOKIE = "3907387", "3992", "5104157", "5176517"
PARTS = ("athlete", "bio", "stats", "playoffs")


def answers(player_id):
    return json.loads((PLAYERS_DIR / f"{player_id}.json").read_text())


def career(player_id=LEBRON, **changes):
    raw = {**answers(player_id), **changes}
    return parse_career(player_id, *(raw[part] for part in PARTS))


class FakeEspn:
    """Answers from the files. `broken` parts fail, and nothing is answered while `gate` is shut."""

    def __init__(self):
        self.requests = []
        self.broken = set()
        self.gate = threading.Event()
        self.gate.set()
        self.most_players = 0
        self._active = []
        self._lock = threading.Lock()

    def handle(self, request):
        player_id, part = re.fullmatch(r".*/athletes/(\d+)(?:/(\w+))?", request.url.path).groups()
        part = part or "athlete"
        if part == "stats" and request.url.params["seasontype"] == "3":
            part = "playoffs"
        with self._lock:
            self.requests.append((player_id, part))
            self._active.append(player_id)
            self.most_players = max(self.most_players, len(set(self._active)))
        self.gate.wait(10)
        with self._lock:
            self._active.remove(player_id)
        if part in self.broken:
            return httpx.Response(503)
        return httpx.Response(200, json=answers(player_id)[part])

    def take(self):
        requests, self.requests = self.requests, []
        return sorted(requests)


@pytest.fixture(autouse=True)
def espn(monkeypatch):
    """Before `app`, which makes its client when it starts."""
    fake = FakeEspn()
    client = EspnClient(httpx.MockTransport(fake.handle))
    monkeypatch.setattr("app.main.EspnClient", lambda: client)
    yield fake
    fake.gate.set()


@pytest.fixture
def on_roster(load):  # noqa: F811
    def add(*player_ids, team_id="20"):
        load([roster(team_id, *(athlete(player_id) for player_id in player_ids))])

    return add


def visit(client, player_id=LEBRON):
    response = client.get(f"/api/players/{player_id}")
    assert response.status_code == 200
    return response.json()


def until(condition):
    deadline = time.monotonic() + 5
    while not condition():
        assert time.monotonic() < deadline, "It never happened"
        time.sleep(0.005)


# The list


def test_no_players_before_the_first_import(client, espn):
    response = client.get("/api/players")
    assert (response.status_code, response.json()) == (200, [])
    assert espn.requests == []


def test_all_players_by_name(client, espn, load):  # noqa: F811
    load(
        [
            roster("20", athlete("7", "Zed Young"), athlete("30", "Al Smith", jersey="00")),
            roster("14", athlete("4", "Al Smith", jersey=None, position=None)),
            roster("9", athlete("5", "Moe Berg", position="C")),
        ]
    )
    found = client.get("/api/players").json()
    # The two with the same name are ordered by id, which is text.
    assert [(player["id"], player["name"], player["team_id"]) for player in found] == [
        ("30", "Al Smith", "20"),
        ("4", "Al Smith", "14"),
        ("5", "Moe Berg", "9"),
        ("7", "Zed Young", "20"),
    ]
    assert found[1] == {
        "id": "4",
        "name": "Al Smith",
        "photo_url": "https://a.espncdn.com/combiner/i?img=/i/headshots/nba/players/full/4.png"
        "&w=96&h=70",
        "jersey": None,
        "position": None,
        "roster_status": "on_team",
        "team_id": "14",
    }
    assert (found[0]["jersey"], found[2]["position"]) == ("00", "C")
    (on_team_page,) = client.get("/api/teams/14").json()["players"]
    assert found[1]["photo_url"] == on_team_page["photo_url"]
    assert espn.requests == []


def test_the_list_is_one_query_and_opens_no_career(client, app, espn, on_roster, monkeypatch):
    on_roster(LEBRON, DURANT, HARDEN)
    opened = []
    monkeypatch.setattr(careers.Careers, "get", lambda _self, player_id: opened.append(player_id))
    statements = []

    def record(_connection, _cursor, statement, *_):
        statements.append(statement)

    event.listen(app.state.engine, "before_cursor_execute", record)
    try:
        assert len(client.get("/api/players").json()) == 3
    finally:
        event.remove(app.state.engine, "before_cursor_execute", record)
    # The others are the login check's.
    others = [text for text in statements if "roster_players" not in text]
    assert len(statements) - len(others) == 1
    assert all("FROM login_sessions" in text or "FROM users" in text for text in others), others
    assert (opened, espn.requests) == ([], [])


# The page


def test_page(client, on_roster, load):  # noqa: F811
    on_roster(LEBRON)
    load(report=injuries(injury(LEBRON)))
    page = visit(client)
    found = page.pop("career")
    # From the fixed lists: the clock of the tests is before their date.
    assert page.pop("all_time") == [
        {"stat": "points", "rank": 1, "total": 43874},
        {"stat": "assists", "rank": 3, "total": 12172},
        {"stat": "three_pointers", "rank": 6, "total": 2680},
    ]
    assert page == {
        "id": LEBRON,
        "name": "Test Player",
        "nicknames": ["King James", "The King"],
        "photo_url": "https://a.espncdn.com/combiner/i?img=/i/headshots/nba/players/full/1966.png"
        "&w=320&h=233",
        "jersey": "1",
        "position": "G",
        "roster_status": "on_team",
        "team": {
            "id": "20",
            "abbreviation": "PHI",
            "name": "Philadelphia 76ers",
            "logo_url": logo("phi"),
        },
        "availability": {
            "status": "out",
            "reason": "Left groin",
            "expected_return": "2026-12-26",
            "updated_at": "2026-12-24T01:36:00Z",
            "absence": None,  # no game was played
        },
        "career_updated_at": NOW_TEXT,
    }
    regular, playoffs = found.pop("regular_season"), found.pop("playoffs")
    awards = found.pop("awards")
    assert found == {
        "age": 41,
        "height_inches": 81,
        "weight_pounds": 250,
        "birthplace": "Akron, OH",
        "draft": {"year": 2003, "round": 1, "pick": 1, "team": "CLE"},
        "joined": 2003,
        "seasons_played": 24,
        "teams": [
            {
                "name": "Philadelphia 76ers",
                "team_id": "20",
                "logo_url": logo("phi"),
                "periods": [{"from": 2026, "to": None}],
            },
            {
                "name": "Los Angeles Lakers",
                "team_id": "13",
                "logo_url": logo("lal"),
                "periods": [{"from": 2018, "to": 2026}],
            },
            {
                "name": "Cleveland Cavaliers",
                "team_id": "5",
                "logo_url": logo("cle"),
                "periods": [{"from": 2014, "to": 2018}, {"from": 2003, "to": 2010}],
            },
            {
                "name": "Miami Heat",
                "team_id": "14",
                "logo_url": logo("mia"),
                "periods": [{"from": 2010, "to": 2014}],
            },
        ],
        "titles": [
            {"season": "2019-20", "team": "Los Angeles Lakers"},
            {"season": "2015-16", "team": "Cleveland Cavaliers"},
            {"season": "2012-13", "team": "Miami Heat"},
            {"season": "2011-12", "team": "Miami Heat"},
        ],
    }
    assert awards[0] == {
        "name": "MVP",
        "college": False,
        "seasons": ["2012-13", "2011-12", "2009-10", "2008-09"],
    }
    assert [award["name"] for award in awards[1:3]] == ["Finals MVP", "All-Star"]
    assert len(awards) == 13
    assert regular["averages"] == {
        "games": 1645, "minutes": 37.6, "points": 26.7, "rebounds": 7.4, "assists": 7.4,
        "steals": 1.5, "blocks": 0.7,
        "field_goal_pct": 50.7, "three_point_pct": 34.9, "free_throw_pct": 73.7,
    }  # fmt: skip
    assert regular["totals"] == {
        "games": 1645, "points": 43850, "rebounds": 12242, "assists": 12166,
        "steals": 2441, "blocks": 1198, "double_doubles": 627, "triple_doubles": 126,
    }  # fmt: skip
    assert (regular["seasons"][0]["season"], regular["seasons"][0]["team"]) == ("2026-27", "PHI")
    assert (regular["seasons"][-1]["season"], regular["seasons"][-1]["team"]) == ("2003-04", "CLE")
    assert regular["seasons"][-1]["averages"]["points"] == 20.9
    assert playoffs["totals"]["games"] == 302


def test_other_players_are_never_asked_for(client, espn, on_roster):
    on_roster(LEBRON)
    for player_id in (DURANT, "nope", "0"):
        response = client.get(f"/api/players/{player_id}")
        assert (response.status_code, response.json()["code"]) == (404, "not_found")
    assert espn.requests == []


def test_our_own_data_is_always_fresh(client, espn, on_roster, load):  # noqa: F811
    on_roster(LEBRON, DURANT)
    assert visit(client)["availability"]["status"] == "unknown"
    espn.take()
    load([roster("14", athlete(LEBRON, jersey="6"))], report=injuries(injury(DURANT)))
    page = visit(client)
    assert (page["team"]["abbreviation"], page["jersey"]) == ("MIA", "6")
    assert page["availability"]["status"] == "available"
    assert page["career"]["seasons_played"] == 24  # survives a new roster
    assert espn.requests == []


def test_teams_of_a_career_saved_before(client, db, espn, on_roster):
    """They had a name and a logo then, and show the way to today's team at once."""
    on_roster(DURANT)
    visit(client, DURANT)
    row = db.get(PlayerCareer, DURANT)
    teams = [{k: v for k, v in team.items() if k != "team_id"} for team in row.career["teams"]]
    teams.append({"name": "Rucker Park", "logo_url": None, "periods": []})
    row.career = {**row.career, "teams": teams}
    db.commit()
    espn.take()
    page = visit(client, DURANT)
    found = {team["name"]: team["team_id"] for team in page["career"]["teams"]}
    assert (found["Seattle SuperSonics"], found["Houston Rockets"]) == ("25", "10")
    assert found["Rucker Park"] is None
    assert espn.requests == []


def test_a_player_without_a_nickname(client, on_roster):
    on_roster(POPE)
    assert visit(client, POPE)["nicknames"] == []


# What we read from ESPN's answers


@pytest.mark.parametrize(
    ("player_id", "seasons"),
    [
        (LEBRON, ["2019-20", "2015-16", "2012-13", "2011-12"]),
        (POPE, ["2022-23", "2019-20"]),
        (PORZINGIS, ["2023-24"]),
        (DURANT, ["2017-18", "2016-17"]),
        (HARDEN, []),
        (WEMBANYAMA, []),
        (ROOKIE, []),
    ],
)
def test_titles(player_id, seasons):
    assert [title.season for title in career(player_id).titles] == seasons


def test_champions():
    assert list(CHAMPIONS) == list(range(2004, 2027))
    assert set(CHAMPIONS.values()) <= TEAM_IDS


def test_rookie_without_a_game():
    found = career(ROOKIE)
    assert (found.height_inches, found.birthplace) == (79, "Kent, WA")
    assert (found.draft, found.joined, found.seasons_played) == (None, None, 0)
    assert (found.teams, found.titles, found.awards) == ([], [], [])
    for stats in (found.regular_season, found.playoffs):
        assert (stats.averages, stats.totals, stats.seasons) == (None, None, [])


def test_season_with_several_teams():
    found = career(HARDEN)
    lines = [
        (line.season, line.team, line.averages.games)
        for line in found.regular_season.seasons
        if line.season in ("2020-21", "2021-22", "2022-23")
    ]
    assert lines == [
        ("2022-23", "PHI", 58),
        ("2021-22", None, 65),
        ("2021-22", "PHI", 21),
        ("2021-22", "BKN", 44),
        ("2020-21", None, 44),
        ("2020-21", "BKN", 36),
        ("2020-21", "HOU", 8),
    ]
    assert found.seasons_played == 18


def test_seasons_without_a_game_do_not_count():
    """ESPN calls this his 10th season."""
    found = career(SIMMONS)
    assert (found.draft.year, found.joined, found.seasons_played) == (2016, 2017, 7)
    raw = answers(LEBRON)["stats"]
    raw["categories"][0]["statistics"][0]["stats"][0] = "0"
    found = career(stats=raw)
    assert (found.joined, found.seasons_played) == (2004, 23)
    assert found.regular_season.seasons[-1].season == "2004-05"


def test_joined_without_a_debut_year():
    assert career(WEMBANYAMA).joined == 2023


def test_team_that_is_gone():
    found = career(DURANT)
    assert [(team.name, team.logo_url is None) for team in found.teams[-2:]] == [
        ("Oklahoma City Thunder", False),
        ("Seattle SuperSonics", True),
    ]
    assert [line.team for line in found.regular_season.seasons[-2:]] == ["OKC", "SEA"]
    assert found.draft.team == "SEA"


def test_the_team_now_comes_first():
    """ESPN lists Atlanta first."""
    teams = career(PORZINGIS).teams
    assert [team.name for team in teams[:3]] == [
        "Golden State Warriors",
        "Atlanta Hawks",
        "Boston Celtics",
    ]
    assert (teams[1].periods[0].from_, teams[1].periods[0].to) == (2025, 2026)


def test_awards_we_do_not_know_come_last():
    awards = [
        {"name": "Best Hat", "league": "nba", "seasons": ["2007"]},
        {"name": "Finals MVP", "league": "nba", "seasons": ["2012", "2016"]},
        {"name": "Best Socks", "league": "nba", "seasons": ["2008"]},
        {"name": "MVP", "league": "nba", "seasons": ["2009"]},
    ]
    found = career(bio={"awards": awards}).awards
    assert [award.name for award in found] == ["MVP", "Finals MVP", "Best Hat", "Best Socks"]
    assert found[1].seasons == ["2015-16", "2011-12"]


def test_college_awards_are_marked_and_come_last():
    names = [(award.name, award.college) for award in career(DURANT).awards]
    assert names[0] == ("MVP", False)
    college = [name for name, is_college in names if is_college]
    assert {"Wooden Award", "Naismith Award"} <= set(college)
    assert names[-len(college) :] == [(name, True) for name in college]
    assert not any(award.college for award in career(LEBRON).awards)


def test_the_same_award_in_college_is_another_one():
    awards = [
        {"name": "MVP", "league": "mens-college-basketball", "seasons": ["2007"]},
        {"name": "Best Hat", "league": "nba", "seasons": ["2010"]},
        {"name": "MVP", "league": "nba", "seasons": ["2014"]},
    ]
    found = career(bio={"awards": awards}).awards
    assert [(award.name, award.college, award.seasons) for award in found] == [
        ("MVP", False, ["2013-14"]),
        ("Best Hat", False, ["2009-10"]),
        ("MVP", True, ["2006-07"]),
    ]


@pytest.mark.parametrize("league", [{}, {"league": None}, {"league": "summer"}, {"league": []}])
def test_unknown_league_is_not_college_but_logged(caplog, league):
    (award,) = career(bio={"awards": [{"name": "MVP", "seasons": ["2009"], **league}]}).awards
    assert award.college is False
    assert "Unknown league" in caplog.text


def test_percentage_without_attempts():
    raw = answers(LEBRON)["stats"]
    _, totals, _ = raw["categories"]
    assert totals["names"][1] == "threePointFieldGoalsMade-threePointFieldGoalsAttempted"
    totals["statistics"][0]["stats"][1] = "0-0"
    totals["statistics"][1]["stats"][1] = "0-1"  # 0.0 attempts per game, but not null
    second, first = career(stats=raw).regular_season.seasons[-2:]
    assert first.averages.three_point_pct is None
    assert first.averages.field_goal_pct == 41.7
    assert second.averages.three_point_pct is not None


def test_stats_are_found_by_name():
    raw = answers(LEBRON)["stats"]
    for category in raw["categories"]:
        category["names"].reverse()
        category["totals"].reverse()
        for row in category["statistics"]:
            row["stats"].reverse()
    assert career(stats=raw) == career()


def test_no_double_doubles():
    """Some players have no such category."""
    raw = answers(LEBRON)["stats"]
    del raw["categories"][2]
    totals = career(stats=raw).regular_season.totals
    assert (totals.points, totals.double_doubles, totals.triple_doubles) == (43850, None, None)


@pytest.mark.parametrize("odd", [None, "", "tall", 7, ["x"], {}])
def test_odd_details_are_null(odd):
    raw = answers(LEBRON)
    names = ("displayHeight", "displayWeight", "displayDraft")
    for name in names:
        raw["athlete"]["athlete"][name] = odd
    raw["athlete"]["athlete"]["age"] = str(odd)
    raw["bio"]["teamHistory"][1]["seasons"] = odd
    raw["bio"]["teamHistory"].append(odd)
    raw["bio"]["awards"].append(odd)
    raw["bio"]["awards"].append({"name": "Best Hat", "seasons": odd})
    found = career(**raw)
    assert (found.age, found.height_inches, found.weight_pounds, found.draft) == (None,) * 4
    assert (len(found.teams), found.teams[-1].periods) == (4, [])
    assert found.seasons_played == 24
    assert len(found.awards) == 12


def test_missing_details():
    raw = answers(LEBRON)
    found = career(athlete={"athlete": {"id": LEBRON}}, bio={"awards": None})
    assert (found.birthplace, found.teams, found.awards) == (None, [], [])
    assert found.joined == 2003
    raw["athlete"]["athlete"] |= {"displayHeight": "7'", "displayDraft": "2003: Rd 2, Pk 40"}
    found = career(**raw)
    assert (found.height_inches, found.draft.pick, found.draft.team) == (84, 40, None)


def test_regular_seasons_are_never_read_as_playoffs():
    found = career(playoffs=answers(LEBRON)["stats"])
    assert (found.titles, found.playoffs.seasons) == ([], [])


def _another_player(raw):
    raw["athlete"]["athlete"]["id"] = DURANT


def _playoffs_as_regular_season(raw):
    raw["stats"] = raw["playoffs"]


def _short_row(raw):
    raw["stats"]["categories"][0]["statistics"][3]["stats"].pop()


def _not_a_number(raw):
    raw["playoffs"]["categories"][0]["statistics"][3]["stats"][1] = "nan"


def _renamed(raw):
    raw["stats"]["categories"][0]["names"][0] = "gp"


@pytest.mark.parametrize(
    "spoil",
    [_another_player, _playoffs_as_regular_season, _short_row, _not_a_number, _renamed],
)
def test_unreadable_careers_are_refused(spoil):
    raw = copy.deepcopy(answers(LEBRON))
    spoil(raw)
    with pytest.raises(EspnError):
        career(**raw)


# When ESPN is asked


def test_kept_for_12_hours(client, espn, on_roster, clock):
    on_roster(LEBRON)
    assert visit(client)["career_updated_at"] == NOW_TEXT
    assert espn.take() == [(LEBRON, part) for part in PARTS[:2] + ("playoffs", "stats")]
    clock.time += timedelta(hours=11, minutes=59)
    assert visit(client)["career_updated_at"] == NOW_TEXT
    assert espn.take() == []
    clock.time += timedelta(minutes=1)
    assert visit(client)["career_updated_at"] == "2026-12-26T03:00:00Z"
    assert len(espn.take()) == 4


@pytest.mark.parametrize("part", PARTS)
def test_a_part_of_a_career_is_a_failure(client, db, espn, on_roster, clock, part):
    on_roster(LEBRON)
    espn.broken = {part}
    page = visit(client)
    assert (page["career"], page["career_updated_at"], page["name"]) == (None, None, "Test Player")
    assert db.get(PlayerCareer, LEBRON) is None
    espn.broken = set()
    espn.take()
    clock.time += timedelta(seconds=59)
    assert visit(client)["career"] is None
    assert espn.take() == []
    clock.time += timedelta(seconds=1)
    assert visit(client)["career"]["seasons_played"] == 24
    assert len(espn.take()) == 4


def test_failure_shows_the_old_copy_with_its_time(client, espn, on_roster, clock):
    on_roster(LEBRON)
    old = visit(client)
    clock.time += timedelta(hours=13)
    espn.broken = {"stats"}
    espn.take()
    for _ in range(2):  # the second visit doesn't ask again
        assert visit(client) == old
        assert len(espn.requests) == 4


def test_a_copy_from_another_version_is_replaced(client, db, espn, on_roster):
    on_roster(LEBRON)
    db.add(PlayerCareer(player_id=LEBRON, fetched_at=NOW, career={"age": 41}))
    db.commit()
    assert visit(client)["career"]["seasons_played"] == 24
    assert len(espn.take()) == 4


def test_a_copy_without_college_marks_is_fetched_again(client, db, espn, on_roster):
    on_roster(DURANT)
    page = visit(client, DURANT)
    saved = db.get(PlayerCareer, DURANT)
    old = copy.deepcopy(saved.career)
    for award in old["awards"]:
        del award["college"]
    saved.career = old
    db.commit()
    espn.take()
    assert visit(client, DURANT) == page
    assert len(espn.take()) == 4
    assert visit(client, DURANT) == page
    assert espn.take() == []


def test_visits_together_ask_once(app, client, espn, on_roster):
    on_roster(LEBRON)
    espn.gate.clear()
    with ThreadPoolExecutor(6) as pool:
        pages = [pool.submit(visit, client) for _ in range(6)]
        until(lambda: len(espn.requests) == 4)
        time.sleep(0.1)
        espn.gate.set()
        assert all(page.result()["career"]["age"] == 41 for page in pages)
    assert len(espn.requests) == 4


def test_only_two_players_at_once(app, espn, on_roster):
    players = [LEBRON, DURANT, HARDEN, SIMMONS]
    on_roster(*players)
    espn.gate.clear()
    with ThreadPoolExecutor(4) as pool:
        found = [pool.submit(app.state.careers.get, player_id) for player_id in players]
        until(lambda: len(espn.requests) == 8)
        time.sleep(0.1)
        assert len(espn.requests) == 8
        espn.gate.set()
        assert all(result.result() for result in found)
    assert espn.most_players == 2
    assert len(espn.requests) == 16


@pytest.mark.parametrize("limit", ["MOST_FETCHES", "MOST_VISITORS"])
def test_over_the_limit_nobody_waits(app, espn, on_roster, monkeypatch, limit):
    monkeypatch.setattr(careers, limit, 1)
    service = careers.Careers(app.state.session_factory, app.state.careers._client, NowClock())
    espn.gate.clear()
    with ThreadPoolExecutor(1) as pool:
        first = pool.submit(service.get, LEBRON)
        until(lambda: len(espn.requests) == 4)
        assert service.get(DURANT) is None
        assert len(espn.requests) == 4
        espn.gate.set()
        assert first.result()
    until(lambda: not service._fetches)
    assert service.get(DURANT)  # not a failure, so there is no minute to wait
    service.stop()


class NowClock:
    def now(self):
        return NOW


def test_a_late_answer_is_for_the_next_visit(client, db, espn, on_roster, monkeypatch):
    monkeypatch.setattr(careers, "WAIT_SECONDS", 0.05)
    on_roster(LEBRON)
    espn.gate.clear()
    assert visit(client)["career"] is None
    espn.gate.set()

    def saved():
        db.rollback()
        return db.get(PlayerCareer, LEBRON) is not None

    until(saved)
    assert visit(client)["career"]["age"] == 41
    assert len(espn.requests) == 4


def test_the_database_is_free_while_waiting(app, client, settings, espn, on_roster, db):
    on_roster(LEBRON)
    db.close()
    espn.gate.clear()
    with ThreadPoolExecutor(1) as pool:
        page = pool.submit(visit, client)
        until(lambda: len(espn.requests) == 4)
        assert app.state.engine.pool.checkedout() == 0
        with closing(sqlite3.connect(settings.database_path, timeout=0)) as connection:
            connection.execute("BEGIN EXCLUSIVE")
            connection.rollback()
        espn.gate.set()
        assert page.result()["career"]


# Sample data


def test_sample_never_asks(client, db, espn, clock):
    load_sample(db, clock)
    page = visit(client)
    assert (page["name"], page["team"]["abbreviation"]) == ("LeBron James", "PHI")
    assert len(page["career"]["titles"]) == 4
    clock.time += timedelta(days=2)
    assert visit(client)["career"] == page["career"]
    assert visit(client, "3975")["career"] is None  # Stephen Curry has no file
    assert espn.requests == []


def test_every_sample_career_has_a_page(client, db, clock):
    load_sample(db, clock)
    player_ids = [path.stem for path in PLAYERS_DIR.glob("*.json")]
    assert len(player_ids) == 11
    for player_id in player_ids:
        assert visit(client, player_id)["career"]["height_inches"]


# A database from before player pages


def test_older_database(app, client, settings, clock, on_roster, add_game, espn):
    on_roster(LEBRON)
    add_game(id="1")
    assert client.post("/api/games/1/pick", json={"side": "home"}).status_code == 201
    app.state.engine.dispose()

    def tables():
        with closing(sqlite3.connect(settings.database_path)) as connection:
            names = connection.execute("SELECT name FROM sqlite_schema WHERE type = 'table'")
            return {
                name: connection.execute(f'SELECT * FROM "{name}"').fetchall()
                for (name,) in names.fetchall()
            }

    with closing(sqlite3.connect(settings.database_path)) as connection:
        connection.execute("DROP TABLE player_careers")
        connection.commit()
    before = tables()
    assert before["picks"]
    assert before["roster_players"]
    with ContractClient(create_app(settings, clock)) as restarted:
        assert tables() == {**before, "player_careers": []}
        restarted.cookies.update(client.cookies)
        assert visit(restarted)["career"]["age"] == 41
        assert restarted.get("/api/games/1").json()["pick"]["side"] == "home"
