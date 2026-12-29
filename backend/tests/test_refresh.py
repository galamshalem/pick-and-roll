import threading
import time
from datetime import UTC, date, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.clock import SystemClock
from app.config import Settings
from app.espn import EspnError
from app.main import create_app
from app.models import Game
from app.nba import TEAMS, later_months
from app.refresh import GameRefresher, TeamRefresher, stop_all
from tests.conftest import account, read_teams
from tests.test_espn import event


class FakeEspn:
    """Knows no team data: those requests always fail."""

    def __init__(self):
        self.requests = []
        self.error = None
        self.events = [event()]

    def injuries(self):
        raise EspnError("no injuries here")

    def scoreboard(self, dates):
        self.requests.append(dates)
        if self.error:
            raise self.error
        return {"events": self.events}


@pytest.fixture
def espn():
    return FakeEspn()


@pytest.fixture
def refresher(app, espn, clock):
    return GameRefresher(app.state.session_factory, espn, clock, seconds=60)


def take(espn):
    requests, espn.requests = espn.requests, []
    return requests


def rounds(refresher, espn, wait=60):
    """What was asked until there was nothing left to do now."""
    for _ in range(20):
        if refresher.refresh() == wait:
            return take(espn)
    raise AssertionError("The refresh never rests")


def test_schedule(refresher, espn, clock):
    # Today first, then this month, the months nearby, the rest of the season so far, and what is
    # still to come.
    past = ["20261225", "202612", "202701", "202611", "202610"]
    assert rounds(refresher, espn) == [*past, "202702", "202703", "202704"]
    assert rounds(refresher, espn) == []
    clock.time += timedelta(seconds=60)
    assert rounds(refresher, espn) == ["20261225"]
    clock.time += timedelta(hours=6)
    assert rounds(refresher, espn) == ["20261225", "202612", "202701"]


def test_months_are_spaced(refresher):
    assert [refresher.refresh() for _ in range(8)] == [2] * 6 + [60, 60]


def test_restart_does_not_import_the_season_again(app, refresher, espn, clock):
    rounds(refresher, espn)
    restarted = GameRefresher(app.state.session_factory, espn, clock, 60)
    assert rounds(restarted, espn) == ["20261225"]


def test_this_month_is_imported_on_every_new_day(refresher, espn, clock):
    espn.events = [event(date="2026-12-28T17:00Z")]
    clock.time = datetime(2026, 12, 26, 4, 0, tzinfo=UTC)  # 23:00 in New York
    rounds(refresher, espn)
    clock.time += timedelta(hours=1)
    assert rounds(refresher, espn) == ["20261226", "202612"]


def test_older_months_are_checked_weekly_for_corrections(refresher, espn, clock):
    rounds(refresher, espn)
    clock.time += timedelta(days=6)
    assert not {"202610", "202703"} & set(rounds(refresher, espn))
    clock.time += timedelta(days=1)
    asked = rounds(refresher, espn)
    assert {"202610", "202611", "202703", "202704"} <= set(asked)


def test_later_months_never_hold_up_the_others(app, clock):
    """A month without games yet is asked for less and less, and nothing waits for it."""

    class NothingYet(FakeEspn):
        def scoreboard(self, dates):
            answer = super().scoreboard(dates)
            return {"events": []} if dates > "202702" and len(dates) == 6 else answer

    espn = NothingYet()
    refresher = GameRefresher(app.state.session_factory, espn, clock, 60)
    first = rounds(refresher, espn)
    assert first[-2:] == ["202702", "202703"]
    asked = []
    for _ in range(24 * 60):
        clock.time += timedelta(minutes=1)
        asked += [month for month in rounds(refresher, espn) if len(month) == 6]
    # After 1, 2, 4 ... minutes: 10 times in the first day, and later once a day.
    assert sum(month > "202702" for month in asked) == 10
    assert asked.count("202612") >= 4  # every 6 hours, as always


def test_a_later_month_is_imported_again_when_it_begins(refresher, espn, clock):
    """What was imported weeks ahead doesn't count as knowing the month's results."""
    clock.time = datetime(2027, 1, 31, 15, 0, tzinfo=UTC)
    rounds(refresher, espn)
    clock.time += timedelta(days=1)
    assert rounds(refresher, espn)[:2] == ["20270201", "202702"]


@pytest.mark.parametrize(
    ("day", "months"),
    [
        (date(2026, 9, 30), []),
        (date(2026, 10, 1), ["202611", "202612", "202701", "202702", "202703", "202704"]),
        (date(2027, 1, 31), ["202702", "202703", "202704"]),
        (date(2027, 4, 1), []),
        (date(2027, 6, 1), []),
    ],
)
def test_later_months(day, months):
    assert later_months(day) == months


def test_no_old_months_in_the_summer(refresher, espn, clock):
    clock.time = datetime(2027, 8, 15, 15, 0, tzinfo=UTC)
    assert rounds(refresher, espn) == ["20270815", "202708"]


def test_games_that_end_after_midnight(refresher, espn, clock, add_game, finish):
    game = add_game(tipoff_at=datetime(2026, 12, 26, 3, 30, tzinfo=UTC), status="live")
    clock.time = datetime(2026, 12, 26, 5, 30, tzinfo=UTC)
    espn.events = [event(date="2026-12-28T17:00Z")]
    rounds(refresher, espn)
    clock.time += timedelta(seconds=60)
    assert rounds(refresher, espn) == ["20261225", "20261226"]
    finish(game, "home")
    clock.time += timedelta(seconds=60)
    assert rounds(refresher, espn) == ["20261226"]


@pytest.mark.parametrize("error", [EspnError("down"), RuntimeError("bug")])
def test_failures_are_survived_and_retried(refresher, espn, clock, error, db):
    espn.error = error
    assert rounds(refresher, espn) == ["20261225", "202612"]
    clock.time += timedelta(seconds=60)
    # Today is asked again every time; the months take turns, and wait longer each time.
    assert rounds(refresher, espn) == ["20261225", "202701"]
    clock.time += timedelta(seconds=60)
    assert rounds(refresher, espn) == ["20261225"]
    espn.error = None
    clock.time += timedelta(seconds=60)
    assert len(rounds(refresher, espn)) == 8
    assert db.scalar(select(Game.id)) == "401909097"


def test_one_broken_month_does_not_stop_the_others(app, clock):
    class OneBroken(FakeEspn):
        def scoreboard(self, dates):
            answer = super().scoreboard(dates)
            return {"events": []} if dates == "202612" else answer

    espn = OneBroken()
    refresher = GameRefresher(app.state.session_factory, espn, clock, 60)
    assert rounds(refresher, espn) == ["20261225", "202612"]
    clock.time += timedelta(seconds=60)
    assert rounds(refresher, espn) == ["20261225", "202701", "202611", "202610", "202612"]


def test_thread_keeps_running_and_stops(app, espn):
    espn.error = RuntimeError("bug")
    refresher = GameRefresher(app.state.session_factory, espn, SystemClock(), 0.01)
    refresher.start()
    deadline = time.monotonic() + 5
    while len(espn.requests) < 6 and time.monotonic() < deadline:
        time.sleep(0.01)
    stop_all([refresher])
    assert len(espn.requests) >= 6
    assert not refresher._thread.is_alive()


@pytest.fixture
def app_with_refresh(tmp_path, monkeypatch, clock):
    def make(fake, **settings):
        monkeypatch.setattr("app.main.EspnClient", lambda: fake)
        return create_app(Settings(database_path=tmp_path / "app.db", **settings), clock)

    return make


def test_requests_do_not_wait_for_espn(app_with_refresh):
    asked, release = threading.Event(), threading.Event()

    class SlowEspn:
        def scoreboard(self, *_args):
            asked.set()
            release.wait(10)
            return {"events": []}

        injuries = averages = roster = scoreboard

    with TestClient(app_with_refresh(SlowEspn())) as client:
        assert asked.wait(5)
        started = time.monotonic()
        assert client.post("/api/auth/register", json=account("dana")).status_code == 201
        assert client.get("/api/games").status_code == 200
        assert time.monotonic() - started < 5
        assert not release.is_set()
        release.set()


@pytest.mark.parametrize("settings", [{"refresh_enabled": False}, {"sample_data": True}])
def test_refresh_is_off(app_with_refresh, espn, settings):
    with TestClient(app_with_refresh(espn, **settings)) as client:
        assert client.get("/api/health").status_code == 200
        time.sleep(0.05)
    assert espn.requests == []


# Team pages


class FakeTeamEspn:
    """Answers with the sample files, and remembers what was asked."""

    def __init__(self):
        self.requests = []
        self.broken = set()
        self.rosters = read_teams("rosters")
        entry = {"date": "2026-12-20T08:00Z", "team": {"id": "1"}, "description": "Fired nobody."}
        self.list = {"transactions": [entry]}

    def trade(self, player_id, old, new):
        players = self.rosters[old]["athletes"]
        player = next(player for player in players if player["id"] == player_id)
        players.remove(player)
        self.rosters[new]["athletes"].append(player)

    def _answer(self, name, payload):
        self.requests.append(name)
        if name in self.broken or "all" in self.broken:
            raise EspnError("down")
        return payload

    def injuries(self):
        return self._answer("injuries", read_teams("injuries"))

    def transactions(self):
        return self._answer("transactions", self.list)

    def averages(self, season):
        assert season == 2027
        return self._answer("averages", read_teams("averages"))

    def roster(self, team_id):
        return self._answer(team_id, self.rosters[team_id])


@pytest.fixture
def team_espn():
    return FakeTeamEspn()


@pytest.fixture
def team_refresher(app, team_espn, clock):
    return TeamRefresher(app.state.session_factory, team_espn, clock, 2, 30)


def run_until_idle(refresher, espn):
    """What was asked before there was nothing left to do now."""
    for _ in range(100):
        if refresher.refresh() == 30:
            return take(espn)
    raise AssertionError("The refresh never rests")


ROSTERS = [team_id for team_id, _, _ in TEAMS]


def test_team_schedule(team_refresher, team_espn, clock):
    assert run_until_idle(team_refresher, team_espn) == [
        "injuries",
        "averages",
        *ROSTERS,
        "transactions",
    ]
    clock.time += timedelta(minutes=14)
    assert run_until_idle(team_refresher, team_espn) == []
    clock.time += timedelta(minutes=1)
    assert run_until_idle(team_refresher, team_espn) == ["injuries"]
    for _ in range(5):
        clock.time += timedelta(hours=1)
        assert run_until_idle(team_refresher, team_espn) == ["injuries", *ROSTERS, "transactions"]
    clock.time += timedelta(hours=1)
    assert run_until_idle(team_refresher, team_espn) == [
        "injuries",
        "averages",
        *ROSTERS,
        "transactions",
    ]


@pytest.mark.parametrize("direction", [1, -1])
def test_a_trade_shows_after_the_next_round(
    team_refresher, team_espn, make_client, clock, direction
):
    """Whichever of the two rosters is imported first. The player keeps his injury and averages."""
    client = make_client("dana")

    def on(team_id):
        found = client.get(f"/api/teams/{team_id}").json()["players"]
        return {player["id"]: player for player in found}

    run_until_idle(team_refresher, team_espn)
    old, new = (ROSTERS[0], ROSTERS[-1])[::direction]
    before = on(old)
    player_id = next(
        player_id
        for player_id, player in before.items()
        if player["averages"] and player["availability"]["status"] == "out"
    )
    team_espn.trade(player_id, old, new)
    clock.time += timedelta(minutes=59)
    run_until_idle(team_refresher, team_espn)
    assert player_id in on(old)
    clock.time += timedelta(minutes=1)
    run_until_idle(team_refresher, team_espn)
    assert player_id not in on(old)
    assert on(new)[player_id] == before[player_id]
    page = client.get(f"/api/players/{player_id}").json()
    assert page["team"]["id"] == new
    assert page["availability"] == before[player_id]["availability"]
    listed = [player for player in client.get("/api/players").json() if player["id"] == player_id]
    assert [player["team_id"] for player in listed] == [new]
    (trade,) = client.get("/api/trades/news").json()["trades"]
    assert [(move["from_team_id"], move["to_team_id"]) for move in trade["moves"]] == [(old, new)]


def minutes_asked(refresher, espn, clock, minutes):
    """After how many minutes something was asked, checking every minute."""
    asked = []
    for minute in range(1, minutes + 1):
        clock.time += timedelta(minutes=1)
        if run_until_idle(refresher, espn):
            asked.append(minute)
    return asked


def test_injuries_are_asked_more_often_in_the_hour_before_a_game(
    team_refresher, team_espn, clock, add_game
):
    run_until_idle(team_refresher, team_espn)
    add_game(tipoff_at=clock.time + timedelta(minutes=90))
    # 60 minutes before tip-off is minute 30. At tip-off, minute 90, picks are closed.
    expected = [15, 30, *range(35, 90, 5), 100, 115]
    assert minutes_asked(team_refresher, team_espn, clock, 115) == expected


@pytest.mark.parametrize("status", ["live", "postponed", "cancelled"])
def test_only_a_game_that_is_still_to_start_counts(
    team_refresher, team_espn, clock, add_game, status
):
    run_until_idle(team_refresher, team_espn)
    add_game(tipoff_at=clock.time + timedelta(minutes=40), status=status)
    assert minutes_asked(team_refresher, team_espn, clock, 30) == [15, 30]


def test_a_failure_is_not_waited_out_when_a_game_is_near(
    team_refresher, team_espn, clock, add_game
):
    run_until_idle(team_refresher, team_espn)
    team_espn.broken = {"injuries"}
    add_game(tipoff_at=clock.time + timedelta(minutes=120))
    asked = minutes_asked(team_refresher, team_espn, clock, 119)
    # 1, 2, 4, 8 and 15 minutes after each failure, but never more than 5 in the last hour.
    assert asked == [15, 16, 18, 22, 30, 45, *range(60, 120, 5)]


def test_requests_are_spaced(team_refresher):
    assert [team_refresher.refresh() for _ in range(34)] == [2] * 33 + [30]


def test_restart_does_not_ask_again(team_refresher, team_espn, app, clock):
    run_until_idle(team_refresher, team_espn)
    restarted = TeamRefresher(app.state.session_factory, team_espn, clock, 2, 30)
    assert run_until_idle(restarted, team_espn) == []


def test_injuries_go_before_waiting_rosters(team_refresher, team_espn, clock):
    for _ in range(5):
        team_refresher.refresh()
    take(team_espn)
    clock.time += timedelta(minutes=15)
    team_refresher.refresh()
    assert take(team_espn) == ["injuries"]


def test_when_espn_is_down_it_is_asked_less_and_less(team_refresher, team_espn, clock):
    team_espn.broken = {"all"}
    # Injuries, averages, the transactions and two rosters, not all 30.
    assert len(run_until_idle(team_refresher, team_espn)) == 5
    count = 0
    for _ in range(4 * 60):
        clock.time += timedelta(minutes=1)
        count += len(run_until_idle(team_refresher, team_espn))
    assert 20 <= count <= 45  # over four hours, for four kinds of data
    team_espn.broken = set()
    clock.time += timedelta(hours=1)
    assert len(run_until_idle(team_refresher, team_espn)) == 33


def test_one_broken_roster_does_not_stop_the_others(team_refresher, team_espn, clock):
    team_espn.broken = {ROSTERS[0]}
    assert run_until_idle(team_refresher, team_espn) == [
        "injuries",
        "averages",
        *ROSTERS,
        "transactions",
    ]
    asked = {}
    for minute in range(1, 12 * 60 + 1):
        clock.time += timedelta(minutes=1)
        for name in run_until_idle(team_refresher, team_espn):
            asked.setdefault(name, []).append(minute)
    every_hour = list(range(60, 12 * 60 + 1, 60))
    assert all(asked[team_id] == every_hour for team_id in ROSTERS[1:])
    # The broken one after 1, 2, 4 ... minutes, and then also every hour.
    assert asked[ROSTERS[0]][:7] == [1, 3, 7, 15, 31, 63, 123]
    assert len(asked[ROSTERS[0]]) <= 17


def test_a_long_outage_is_asked_about_gently(team_refresher, team_espn, clock):
    run_until_idle(team_refresher, team_espn)
    team_espn.broken = {"all"}
    for _ in range(12 * 60):  # until every wait has grown to an hour
        clock.time += timedelta(minutes=1)
        run_until_idle(team_refresher, team_espn)
    asked = []
    for _ in range(48 * 60):
        clock.time += timedelta(minutes=1)
        asked += run_until_idle(team_refresher, team_espn)
    # One of the 30 rosters in an hour, all day long.
    assert sum(name in ROSTERS for name in asked) <= 48
    assert asked.count("averages") <= 48


def test_averages_go_before_waiting_rosters(team_refresher, team_espn, clock):
    """Also after they failed."""
    team_espn.broken = {"averages"}
    run_until_idle(team_refresher, team_espn)
    team_espn.broken = set()
    clock.time += timedelta(hours=1)
    assert run_until_idle(team_refresher, team_espn) == [
        "injuries",
        "averages",
        *ROSTERS,
        "transactions",
    ]


def test_slow_team_requests_do_not_hold_up_games(app_with_refresh, db_games):
    release = threading.Event()

    class SlowTeams(FakeEspn):
        def injuries(self):
            release.wait(10)
            raise EspnError("slow")

    fake = SlowTeams()
    fake.events = [event()]
    app = app_with_refresh(fake)
    with TestClient(app):
        assert db_games(app) == ["401909097"]
        assert not release.is_set()
        release.set()


@pytest.fixture
def db_games():
    def wait(app):
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            with app.state.session_factory() as db:
                if games := list(db.scalars(select(Game.id))):
                    return games
            time.sleep(0.02)
        return []

    return wait
