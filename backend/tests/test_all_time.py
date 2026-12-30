"""Places in the top ten of all time, and All-Star selections."""

import copy
import json
import re
import sqlite3
import time
from contextlib import closing
from dataclasses import replace
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import delete, func, select

from app import all_stars, all_time, careers, refresh
from app.all_stars import PLAYERS, SEASONS, with_all_stars
from app.all_time import MOST_PER_DAY, TRACKED, all_time_places, import_totals, save_totals
from app.champions import CHAMPIONS
from app.espn.client import EspnError, UnusableAnswer
from app.espn.players import parse_leader_totals
from app.leaders import AS_OF, LEADERS
from app.main import create_app
from app.models import PlayerCareer, PlayerTotals, RosterPlayer
from app.refresh import TotalsRefresher
from app.sample import load_sample
from app.schemas import Award
from tests.conftest import ContractClient
from tests.test_players import (
    DURANT,
    HARDEN,
    LEBRON,
    POPE,
    PORZINGIS,
    answers,
    career,
    espn,  # noqa: F401
    on_roster,  # noqa: F401
    until,
    visit,
)
from tests.test_teams import load  # noqa: F401

CURRY, YOUNGER_HARDAWAY = "3975", "2528210"
TODAY = datetime(2026, 12, 30, 15, tzinfo=UTC)
THREES = "threePointFieldGoalsMade-threePointFieldGoalsAttempted"
NAMES = {"points": "points", "rebounds": "totalRebounds", "assists": "assists"}
HOUR = timedelta(hours=1)


def listed(player_id):
    """What the fixed lists say, with a small number for the others."""
    totals = dict.fromkeys(LEADERS, 100)
    for stat, leaders in LEADERS.items():
        for _, total, leader_id in leaders:
            if leader_id == player_id:
                totals[stat] = total
    return totals


def answer(player_id=LEBRON, **changes):
    """A real answer of ESPN with the totals of the fixed lists, and these changes."""
    payload = copy.deepcopy(answers(LEBRON)["stats"])
    (found,) = [item for item in payload["categories"] if item["name"] == "totals"]
    totals = listed(player_id) | changes
    values = {NAMES[stat]: f"{totals[stat]:,}" for stat in NAMES}
    values[THREES] = f"{totals['three_pointers']}-9999"
    found["totals"] = [
        values.get(name, old) for name, old in zip(found["names"], found["totals"], strict=True)
    ]
    return payload


@pytest.fixture(autouse=True)
def today(clock):
    clock.time = TODAY


@pytest.fixture
def save(db):
    def save(player_id=LEBRON, now=TODAY, **changes):
        save_totals(db, player_id, {**listed(player_id), **changes}, now)
        db.commit()

    return save


def places(db, player_id=LEBRON):
    db.expire_all()
    return [(place.stat, place.rank, place.total) for place in all_time_places(db, player_id)]


# The fixed lists


def test_the_lists_of_leaders():
    assert list(LEADERS) == ["three_pointers", "points", "rebounds", "assists"]
    for leaders in LEADERS.values():
        assert len(leaders) == len({name for name, _, _ in leaders}) == 50
        totals = [total for _, total, _ in leaders]
        assert totals == sorted(totals, reverse=True)
        ids = [player_id for _, _, player_id in leaders if player_id]
        assert len(ids) == len(set(ids))
    assert len(TRACKED) == 31
    # One id has one name.
    known = {(player_id, name) for each in LEADERS.values() for name, _, player_id in each}
    assert len({pair for pair in known if pair[0]}) == 31
    assert MOST_PER_DAY.keys() == LEADERS.keys()


def test_sons_do_not_get_the_places_of_their_fathers():
    ids = {name: player_id for each in LEADERS.values() for name, _, player_id in each}
    assert ids["Tim Hardaway Jr."] == YOUNGER_HARDAWAY
    assert ids["Gary Payton"] is None
    assert not {"Tim Hardaway Jr.", "Gary Payton II", "Larry Nance Jr."} & PLAYERS.keys()
    assert YOUNGER_HARDAWAY not in PLAYERS.values()


def test_the_list_of_all_stars():
    assert list(SEASONS) == list(range(2005, 2027))
    assert max(SEASONS) == max(CHAMPIONS)
    assert len(PLAYERS) == len(set(PLAYERS.values())) == 74
    assert {name for names in SEASONS.values() for name in names} == PLAYERS.keys()
    assert all(len(names) == len(set(names)) for names in SEASONS.values())
    assert sum(len(names) for names in SEASONS.values()) == 310


# Reading ESPN's answer


def test_totals_of_a_real_answer():
    assert parse_leader_totals(LEBRON, answers(LEBRON)["stats"]) == {
        "three_pointers": 2678,
        "points": 43850,
        "rebounds": 12242,
        "assists": 12166,
    }


def _filter(name, value):
    def change(payload):
        for item in payload["filters"]:
            if item["name"] == name:
                item["value"] = value

    return change


def _rename(payload):
    for item in payload["categories"]:
        item["names"] = ["other" if name == THREES else name for name in item["names"]]


def _empty(payload):
    payload["categories"] = []


@pytest.mark.parametrize(
    "spoil", [_filter("seasontype", "3"), _filter("league", "wnba"), _rename, _empty]
)
def test_other_answers_are_not_read(spoil):
    payload = answer()
    spoil(payload)
    with pytest.raises(UnusableAnswer):
        parse_leader_totals(LEBRON, payload)


# Which totals we believe


@pytest.mark.parametrize("stat", LEADERS)
def test_a_total_that_cannot_be_right_is_refused_with_the_others(db, save, stat):
    save(points=43_900)
    most = listed(LEBRON)[stat] + (20 if stat == "points" else 0)
    for total in (0, 1, most - 100, most + 1000):
        with pytest.raises(UnusableAnswer, match=stat):
            save(**{"points": 43_905, stat: total})
        db.rollback()
        db.expire_all()
        assert db.get(PlayerTotals, LEBRON).points == 43_900


def test_small_corrections_are_believed(db, save):
    save(points=43_900)
    save(points=43_898)
    assert places(db)[0] == ("points", 1, 43_898)
    with pytest.raises(UnusableAnswer):
        save(points=43_898 - 26)


def test_the_first_answer_is_compared_with_the_fixed_list(db, save):
    with pytest.raises(UnusableAnswer):
        save(points=2_000)
    # Others have no total in the lists yet: Curry isn't there for his rebounds.
    save(CURRY, rebounds=5_051)
    with pytest.raises(UnusableAnswer):
        save(CURRY, rebounds=400)


def test_after_a_long_time_a_total_may_grow_more(db, save):
    save(points=43_900)
    with pytest.raises(UnusableAnswer):
        save(points=45_000, now=TODAY + timedelta(days=1))
    save(points=45_000, now=TODAY + timedelta(days=60))
    assert places(db)[0] == ("points", 1, 45_000)


def test_a_record_game_is_believed(save):
    save(points=43_900)
    save(points=44_000, now=TODAY + timedelta(hours=20))


@pytest.mark.parametrize("player_id", [DURANT, HARDEN, POPE])
def test_answers_of_other_players_are_refused(save, player_id):
    with pytest.raises(UnusableAnswer):
        save(**parse_leader_totals(player_id, answers(player_id)["stats"]))


def test_nobody_writes_between_the_check_and_the_saving(save, settings, monkeypatch):
    """A visit and the daily reading can come together."""
    known = all_time._known

    def check(*args):
        with (
            closing(sqlite3.connect(settings.database_path, timeout=0)) as other,
            pytest.raises(sqlite3.OperationalError, match="locked"),
        ):
            other.execute("BEGIN IMMEDIATE")
        return known(*args)

    monkeypatch.setattr(all_time, "_known", check)
    save()


# The places


def test_places_from_the_fixed_lists(db):
    assert places(db) == [("points", 1, 43874), ("assists", 3, 12172), ("three_pointers", 6, 2680)]
    assert places(db, CURRY) == [("three_pointers", 1, 4339)]
    assert places(db, POPE) == []  # in a list, but not in the top ten
    assert places(db, PORZINGIS) == []


def test_the_same_place_in_the_order_of_the_lists(db, save):
    save(HARDEN, assists=9_100, now=TODAY)
    assert places(db, HARDEN) == [
        ("three_pointers", 2, 3480),
        ("points", 9, 29926),
        ("assists", 10, 9100),
    ]
    save(DURANT, three_pointers=2_452)  # past Korver
    save(HARDEN, points=31_420, now=TODAY + timedelta(days=60))  # past Chamberlain
    assert places(db, HARDEN)[1] == ("points", 8, 31_420)
    assert places(db, DURANT) == [("points", 5, 33263), ("three_pointers", 9, 2452)]


def test_equal_places_are_in_the_order_of_the_lists(db, save, monkeypatch):
    monkeypatch.setitem(all_time.LEADERS, "points", (("LeBron James", 9, LEBRON),))
    monkeypatch.setitem(all_time.LEADERS, "assists", (("LeBron James", 9, LEBRON),))
    monkeypatch.setitem(all_time.LEADERS, "rebounds", (("LeBron James", 9, LEBRON),))
    assert [stat for stat, _, _ in places(db)] == [
        "points",
        "rebounds",
        "assists",
        "three_pointers",
    ]


def test_equal_totals_share_a_place(db, save):
    save(LEBRON, assists=12_091 + 120)
    save("2779", assists=12_552)
    assert ("assists", 3, 12_211) in places(db)
    save(LEBRON, assists=12_552, now=TODAY + timedelta(days=30))
    assert ("assists", 2, 12_552) in places(db)
    assert places(db, "2779") == [("assists", 2, 12_552)]


def test_others_who_overtake_move_him_down(db, save):
    """Harden is tenth in assists. His own total stays, and somebody passes him."""
    assert places(db, HARDEN)[-1] == ("assists", 10, 9075)
    db.add(PlayerTotals(player_id="1966", read_at=TODAY, **listed(LEBRON)))
    db.add(PlayerTotals(player_id="3195", read_at=TODAY, **{**listed("3195"), "assists": 9_076}))
    db.commit()
    assert [stat for stat, _, _ in places(db, HARDEN)] == ["three_pointers", "points"]


def test_a_renewed_list_replaces_older_totals(db, save, monkeypatch):
    save(points=43_900)
    assert places(db)[0] == ("points", 1, 43_900)
    monkeypatch.setattr(all_time, "AS_OF", TODAY + timedelta(days=180))
    assert places(db)[0] == ("points", 1, 43_874)
    assert AS_OF < TODAY


# The page


@pytest.fixture
def saved(db):
    def saved(player_id=LEBRON):
        db.expire_all()
        return db.get(PlayerTotals, player_id)

    return saved


def test_a_visit_brings_the_newest_totals(client, saved, espn, on_roster, monkeypatch):  # noqa: F811
    on_roster(LEBRON)
    raw = answers(LEBRON)
    raw["stats"] = answer(points=43_890)
    monkeypatch.setattr("tests.test_players.answers", lambda _player_id: raw)
    page = visit(client)
    assert page["all_time"][0] == {"stat": "points", "rank": 1, "total": 43_890}
    assert page["career"]["regular_season"]["totals"]["points"] == 43_890
    assert saved().read_at == TODAY


def test_a_visit_keeps_the_older_totals_if_the_new_cannot_be_right(
    client,
    saved,
    espn,  # noqa: F811
    on_roster,  # noqa: F811
    monkeypatch,
    caplog,
):
    on_roster(LEBRON)
    raw = answers(LEBRON)
    raw["stats"] = answer(points=700)
    monkeypatch.setattr("tests.test_players.answers", lambda _player_id: raw)
    page = visit(client)
    assert page["career"]
    assert page["all_time"][0]["total"] == 43_874
    assert saved() is None
    assert "Kept the older totals" in caplog.text


def test_only_players_of_the_lists_are_saved(client, saved, espn, on_roster):  # noqa: F811
    on_roster(PORZINGIS)
    page = visit(client, PORZINGIS)
    assert page["career"]
    assert (page["all_time"], saved(PORZINGIS)) == ([], None)


def test_newer_totals_make_a_career_old(client, save, clock, espn, on_roster):  # noqa: F811
    """Otherwise a game would be in the all-time total, but not in the career below it."""
    on_roster(LEBRON)
    visit(client)
    clock.time += HOUR
    espn.take()
    visit(client)
    assert espn.take() == []
    save(points=43_900, now=clock.time)
    clock.time += HOUR
    espn.broken = {"stats"}
    page = visit(client)
    assert espn.take()
    assert page["career_updated_at"] == "2026-12-30T15:00:00Z"
    assert page["all_time"][0]["total"] == 43_900


def test_a_visit_waits_only_shortly_for_the_newest_game(
    client,
    save,
    clock,
    espn,  # noqa: F811
    on_roster,  # noqa: F811
    monkeypatch,
):
    assert (careers.UPDATE_WAIT_SECONDS, careers.WAIT_SECONDS) == (2, 12)
    monkeypatch.setattr(careers, "UPDATE_WAIT_SECONDS", 0.05)
    on_roster(LEBRON)
    visit(client)
    clock.time += HOUR
    save(points=43_900, now=clock.time)
    espn.take()
    espn.gate.clear()  # ESPN hangs
    started = time.monotonic()
    page = visit(client)
    assert time.monotonic() - started < 5
    assert (page["career"]["age"], page["career_updated_at"]) == (41, "2026-12-30T15:00:00Z")
    espn.gate.set()
    # The late answer is there for the next visit.
    until(lambda: visit(client)["career_updated_at"] == "2026-12-30T16:00:00Z")
    assert len(espn.take()) == 4


@pytest.mark.parametrize("is_old", [True, False])
def test_the_normal_wait_for_an_old_or_missing_career(
    client,
    save,
    clock,
    espn,  # noqa: F811
    on_roster,  # noqa: F811
    monkeypatch,
    is_old,
):
    on_roster(LEBRON)
    if is_old:
        visit(client)
        clock.time += careers.KEEP
    save(now=clock.time)
    waits = []
    fetched = careers.Careers._fetched

    def record(self, player_id, seconds):
        waits.append(seconds)
        return fetched(self, player_id, seconds)

    monkeypatch.setattr(careers.Careers, "_fetched", record)
    assert visit(client)["career"]
    assert waits == [12]


def test_places_without_a_career(client, espn, on_roster):  # noqa: F811
    on_roster(LEBRON)
    espn.broken = {"athlete"}
    page = visit(client)
    assert (page["career"], len(page["all_time"])) == (None, 3)


def test_sample_data(client, db, clock, espn):  # noqa: F811
    load_sample(db, clock)
    page = visit(client, CURRY)
    assert page["all_time"] == [{"stat": "three_pointers", "rank": 1, "total": 4339}]
    assert page["career"] is None
    page = visit(client)
    assert [place["rank"] for place in page["all_time"]] == [1, 3, 6]
    assert len(all_star(page)["seasons"]) == 22
    assert espn.requests == []


# All-Stars


def all_star(page):
    (found,) = [award for award in page["career"]["awards"] if award["name"] == "All-Star"]
    return found


def test_all_star_is_after_the_finals_mvp(client, db, espn, on_roster):  # noqa: F811
    on_roster(LEBRON, HARDEN, PORZINGIS, POPE)
    awards = visit(client)["career"]["awards"]
    assert [award["name"] for award in awards[:4]] == [
        "MVP",
        "Finals MVP",
        "All-Star",
        "All-NBA 1st Team",
    ]
    assert awards[2]["seasons"][:2] == ["2025-26", "2024-25"]
    assert (len(awards[2]["seasons"]), awards[2]["college"]) == (22, False)
    # Harden has an MVP award without one of the Finals.
    names = [award["name"] for award in visit(client, HARDEN)["career"]["awards"]]
    assert names[:2] == ["MVP", "All-Star"]
    awards = visit(client, PORZINGIS)["career"]["awards"]
    assert (awards[0]["name"], awards[0]["seasons"]) == ("All-Star", ["2017-18"])
    assert "All-Star" not in str(visit(client, POPE)["career"]["awards"])
    # A line added later must count at once.
    for saved in db.scalars(select(PlayerCareer)):
        assert "All-Star" not in [award["name"] for award in saved.career["awards"]]


def test_a_new_line_counts_for_saved_careers(client, espn, on_roster, monkeypatch):  # noqa: F811
    on_roster(POPE)
    visit(client, POPE)
    espn.take()
    monkeypatch.setitem(all_stars._SEASONS_OF, POPE, {"2026-27"})
    assert all_star(visit(client, POPE))["seasons"] == ["2026-27"]
    assert espn.requests == []


def test_college_awards_stay_last():
    before = career(LEBRON)
    college = Award(name="MVP", college=True, seasons=["2001-02"])
    before = before.model_copy(update={"awards": [college]})
    after = with_all_stars(LEBRON, before)
    assert [award.name for award in after.awards] == ["All-Star", "MVP"]
    assert before.awards == [college]


def test_an_all_star_award_of_espn_joins_ours():
    awards = [
        Award(name="Rookie of the Year", college=False, seasons=["2015-16"]),
        Award(name="All-Star", college=False, seasons=["2026-27", "2017-18"]),
        Award(name="All-Star", college=True, seasons=["2013-14"]),
    ]
    before = career(PORZINGIS).model_copy(update={"awards": awards})
    after = with_all_stars(PORZINGIS, before).awards
    assert [(award.name, award.college, award.seasons) for award in after] == [
        ("All-Star", False, ["2026-27", "2017-18"]),
        ("Rookie of the Year", False, ["2015-16"]),
        ("All-Star", True, ["2013-14"]),
    ]


# Once a day


class TotalsEspn:
    def __init__(self):
        self.requests = []
        self.broken = set()
        self.changes = {}

    def player_stats(self, player_id, season_type):
        assert season_type == "2"
        self.requests.append(player_id)
        if player_id in self.broken or "all" in self.broken:
            raise EspnError("down")
        return answer(player_id, **self.changes.get(player_id, {}))


@pytest.fixture
def source():
    return TotalsEspn()


@pytest.fixture
def refresher(app, source, clock):
    return TotalsRefresher(app.state.session_factory, source, clock, 10, 30)


def run(refresher, source):
    source.requests.clear()
    for _ in range(100):
        if refresher.refresh() == 30:
            return list(source.requests)
    raise AssertionError("The refresh never rests")


def at(clock, day, hour, minute=0):
    clock.time = datetime(2026, 12, day, hour, minute, tzinfo=UTC)


def test_only_players_of_the_lists_on_a_roster(refresher, source, saved, on_roster):  # noqa: F811
    assert run(refresher, source) == []
    on_roster(LEBRON, PORZINGIS, CURRY)
    source.changes[LEBRON] = {"points": 43_900}
    assert sorted(run(refresher, source)) == [LEBRON, CURRY]
    assert (saved().points, saved().read_at) == (43_900, TODAY)


def test_once_a_day_after_the_nights_games(app, refresher, source, clock, on_roster):  # noqa: F811
    on_roster(LEBRON)
    at(clock, 30, 11, 59)  # the night's games may still be missing
    assert run(refresher, source) == [LEBRON]
    at(clock, 30, 12)
    assert run(refresher, source) == [LEBRON]
    for day, hour in ((30, 13), (30, 23), (31, 5), (31, 11)):
        at(clock, day, hour)
        again = TotalsRefresher(app.state.session_factory, source, clock, 10, 30)
        assert run(again, source) == []  # a restart doesn't repeat it either
    at(clock, 31, 12, 1)
    assert run(refresher, source) == [LEBRON]


def test_a_visit_counts_as_the_reading(refresher, source, clock, save, on_roster):  # noqa: F811
    on_roster(LEBRON, DURANT)
    save()
    assert run(refresher, source) == [DURANT]


def test_a_time_in_the_future_is_read_again(refresher, source, clock, save, on_roster):  # noqa: F811
    on_roster(LEBRON)
    save(now=TODAY + timedelta(days=3))
    assert run(refresher, source) == [LEBRON]


def test_a_broken_player_does_not_stop_the_others(refresher, source, clock, on_roster, saved):  # noqa: F811
    on_roster(LEBRON, DURANT, HARDEN, CURRY)
    source.broken = {LEBRON}
    source.changes[DURANT] = {"points": 3}  # answered, but it can't be right
    assert sorted(run(refresher, source)) == sorted([LEBRON, DURANT, HARDEN, CURRY])
    assert (saved(), saved(DURANT)) == (None, None)
    assert run(refresher, source) == []
    clock.time += timedelta(minutes=1)
    assert sorted(run(refresher, source)) == [LEBRON, DURANT]
    clock.time += timedelta(minutes=1)
    assert run(refresher, source) == []  # twice as long now
    source.broken, source.changes = set(), {}
    clock.time += timedelta(minutes=1)
    assert sorted(run(refresher, source)) == [LEBRON, DURANT]


def test_all_wait_when_espn_is_down(refresher, source, clock, on_roster):  # noqa: F811
    on_roster(*TRACKED)
    source.broken = {"all"}
    assert len(run(refresher, source)) == 2
    asked = 0
    for _ in range(120):
        clock.time += timedelta(minutes=1)
        asked += len(run(refresher, source))
    assert asked < 10
    source.broken = set()
    clock.time += HOUR
    asked = run(refresher, source)
    assert len(asked) >= 25


def test_totals_stay_when_he_leaves_the_league(db, refresher, source, on_roster, clock):  # noqa: F811
    on_roster(LEBRON)
    source.changes[LEBRON] = {"points": 43_900}
    run(refresher, source)
    db.execute(delete(RosterPlayer))
    db.commit()
    clock.time += timedelta(days=2)
    assert run(refresher, source) == []
    assert places(db)[0] == ("points", 1, 43_900)


def test_sample_data_is_never_changed(db, clock, source):
    load_sample(db, clock)
    with pytest.raises(EspnError, match="sample"):
        import_totals(db, source, LEBRON, TODAY)
    assert source.requests == []


def test_the_app_starts_it_only_for_real_games(tmp_path, clock, monkeypatch, settings):
    started = []
    kinds = [name for name in dir(refresh) if re.fullmatch(r"\w+(Refresher|Maker)", name)]
    for kind in kinds:
        monkeypatch.setattr(f"app.refresh.{kind}.start", lambda self: started.append(self.name))
        monkeypatch.setattr(f"app.refresh.{kind}.wait_until_stopped", lambda *_: None)
    real = replace(settings, database_path=tmp_path / "real.db", refresh_enabled=True)
    demo = replace(real, database_path=tmp_path / "sample.db", sample_data=True)
    for each in (real, demo):
        with ContractClient(create_app(each, clock)):
            pass
    assert started.count("refresh-totals") == 1


def test_a_database_from_before(app, client, db, settings, clock, espn, on_roster):  # noqa: F811
    on_roster(LEBRON)
    visit(client)
    clock.time += HOUR
    db.close()
    app.state.engine.dispose()
    with closing(sqlite3.connect(settings.database_path)) as connection:
        connection.execute("DROP TABLE player_totals")
        (career_before,) = connection.execute("SELECT career FROM player_careers").fetchone()
    assert "All-Star" not in [award["name"] for award in json.loads(career_before)["awards"]]
    espn.take()
    with ContractClient(create_app(settings, clock)) as restarted:
        restarted.cookies.update(client.cookies)
        page = visit(restarted)
        assert len(all_star(page)["seasons"]) == 22
        assert page["all_time"][0] == {"stat": "points", "rank": 1, "total": 43_874}
        with restarted.app.state.session_factory() as session:
            assert session.scalar(select(func.count()).select_from(PlayerTotals)) == 0
    assert espn.requests == []
