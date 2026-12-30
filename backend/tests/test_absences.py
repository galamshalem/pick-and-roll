"""How many games a player who is out has missed, and since when."""

import copy
import sqlite3
from contextlib import closing
from datetime import UTC, date, datetime, timedelta

import pytest
from sqlalchemy import event

from app.espn.client import EspnError
from app.espn.summaries import NoDetails, import_benched, import_details, parse_summary
from app.main import create_app
from app.models import GameDetails, PlayerMove
from app.nba import FORMER_NAMES, TEAM_ID_OF_NAME, TEAM_IDS, TEAMS
from app.nicknames import NICKNAMES
from app.refresh import DetailsRefresher
from app.sample import load_sample
from tests.conftest import NOW, ContractClient
from tests.test_players import DURANT, HARDEN, LEBRON, career, on_roster, visit  # noqa: F401
from tests.test_players import espn as players_espn  # noqa: F401
from tests.test_recap import (  # noqa: F401
    HOME,
    TIPOFF,
    add_final,
    espn,
    recap,
    run,
    summary,
)
from tests.test_teams import athlete, injuries, injury, load, players, roster  # noqa: F401

BOSTON, NEW_YORK, MIAMI, DENVER = "2", "18", "14", "7"
HE, OTHER = "1", "77"


def evening(day, hour=19, month=12):
    """A moment in December in New York."""
    return datetime(2026, month, day, hour, tzinfo=UTC) + timedelta(hours=5)


@pytest.fixture
def game(add_game, db):
    """A finished game of Boston. `played` and `benched` are ids; None means no details."""

    def add(day, played=(), benched=(), home=BOSTON, away=MIAMI, hour=19, month=12, **changes):
        found = add_game(
            tipoff_at=evening(day, hour, month),
            home_team_id=home,
            away_team_id=away,
            **{"status": "final", "home_score": 100, "away_score": 90, "winner": "home"} | changes,
        )
        if played is not None:
            db.add(
                GameDetails(
                    game_id=found.id,
                    read_at=NOW,
                    has_report=True,
                    home_score=100,
                    away_score=90,
                    periods=[],
                    home_best={},
                    away_best={},
                    events=[],
                    players={id_: {"name": "?", "side": "home"} for id_ in (OTHER, *played)},
                    benched=benched,
                )
            )
            db.commit()
        return found

    return add


@pytest.fixture(autouse=True)
def out(app, load):  # noqa: F811
    app.state.careers.stop()  # asks ESPN nothing
    load([roster(BOSTON, athlete(HE))], report=injuries(injury(HE)))


@pytest.fixture
def move(db):
    def add(old, new, left, found=None, **changes):
        db.add(
            PlayerMove(
                player_id=HE,
                name="?",
                from_team_id=old,
                to_team_id=new,
                last_seen_at=left - timedelta(hours=1),
                left_at=left,
                found_at=found or left,
                **changes,
            )
        )
        db.commit()

    return add


def absence(client, player_id=HE, team_id=BOSTON):
    """The same on both pages, as (games missed, since, last played) in days of December."""
    found = players(client, team_id)[player_id]["availability"]
    assert client.get(f"/api/players/{player_id}").json()["availability"] == found
    its = found["absence"]
    if its is None:
        return None

    def day(text):
        if text is None:
            return None
        there = date.fromisoformat(text)
        return there.day if there.month == 12 else (there.month, there.day)

    return its["games_missed"], day(its["since"]), day(its["last_played"])


def test_games_since_the_last_one(client, game):
    game(10, [HE])
    game(12)
    game(14, [HE])
    game(16)
    game(18)
    game(18, home=DENVER)  # of other teams
    game(20, home=MIAMI, away=BOSTON)
    assert absence(client) == (3, 16, 14)


def test_the_day_is_the_one_in_new_york(client, game):
    game(10, [HE])
    assert game(16, hour=22).tipoff_at.day == 17
    assert absence(client) == (1, 16, 10)


def test_the_bench_only_delays_the_beginning(client, game):
    game(10, [HE])
    game(12, benched=[HE])
    game(14, benched=[HE])
    assert absence(client) == (0, None, 10)
    game(16, benched=[OTHER])
    assert absence(client) == (1, 16, 10)
    game(18, benched=[HE])  # ESPN also writes this for injured players
    game(20)
    assert absence(client) == (3, 16, 10)
    game(22, [HE])
    game(23, benched=[HE])
    assert absence(client) == (0, None, 22)


def test_the_bench_from_the_start_of_the_season(client, game):
    game(10, benched=[HE])
    game(12, benched=[HE])
    assert absence(client) == (0, None, None)
    game(14)
    game(16, benched=[HE])
    assert absence(client) == (2, 14, None)


MELTON = {
    14: "played",
    16: "",
    18: "",
    20: "",
    22: "bench",
    23: "",
    25: "bench",
    27: "",
    28: "bench",
}
SHANNON = {21: "played", 23: "", 25: "", 27: "", 29: "bench"}


@pytest.mark.parametrize(
    ("rows", "expected"), [(MELTON, (8, 16, 14)), (SHANNON, (4, 23, 21))], ids=["Melton", "Shannon"]
)
def test_real_players_with_a_coachs_decision_while_injured(client, game, clock, rows, expected):
    clock.time = evening(30)
    for day, row in rows.items():
        game(day, [HE] if row == "played" else [], benched=[HE] if row == "bench" else [])
    assert absence(client) == expected


def test_a_game_that_does_not_count_can_start_it(client, game):
    game(10, [HE])
    game(12, counts_for_record=False)
    game(14, benched=[HE])
    assert absence(client) == (1, 14, 10)


def test_games_from_before_the_bench_was_kept(client, game):
    game(10, [HE], benched=None)
    game(12, benched=None)
    assert absence(client) == (1, 12, 10)


def test_not_once_this_season(client, game):
    game(20, [HE], month=3, season=2026)
    game(25, month=10)
    game(12)
    assert absence(client) == (2, (10, 25), None)


def test_his_team_has_not_played_since(client, game):
    game(10, [HE])
    assert absence(client) == (0, None, 10)


def test_nothing_is_known_before_the_first_game(client, add_game):
    add_game(home_team_id=BOSTON, hours=2)
    assert absence(client) is None


def test_only_games_of_the_record_are_counted(client, game):
    game(10, [HE])
    game(12, counts_for_record=False)
    game(14)
    assert absence(client) == (1, 14, 10)
    # But he was able to play in the Cup final.
    game(16, [HE], counts_for_record=False)
    game(18)
    assert absence(client) == (1, 18, 16)


def test_games_that_are_not_over(client, game):
    game(10, [HE])
    game(25, None, hour=9, status="live", winner=None)
    game(20, None, status="postponed", winner=None)
    assert absence(client) == (0, None, 10)


@pytest.mark.parametrize("label", ["Day-To-Day", "Suspension", None])
def test_only_for_players_who_are_out(client, game, load, label):  # noqa: F811
    game(10)
    load(report=injuries(injury(HE, label), injury("99")))
    assert absence(client) is None
    load(report=injuries(injury("99")))
    assert absence(client) is None


def test_a_game_time_decision_has_none(client, game, load):  # noqa: F811
    game(10)
    gtd = {"fantasyStatus": {"abbreviation": "GTD"}, "returnDate": "2026-12-20"}
    load(report=injuries(injury(HE, **gtd)))
    assert players(client, BOSTON)[HE]["availability"]["status"] == "questionable"
    assert absence(client) is None


# Games we don't know enough about


def test_an_older_game_without_details_can_change_everything(client, game):
    game(10, [HE])
    game(12)
    game(14, None)
    game(16)
    assert absence(client) is None


def test_a_game_without_details_from_before_he_played(client, game):
    game(8, None)
    game(10, [HE])
    game(12)
    assert absence(client) == (1, 12, 10)


def test_he_was_on_the_bench_after_an_unknown_game(client, game):
    """The games he missed are known then, but not when he last played."""
    game(10, [HE])
    game(12, None)
    game(14, benched=[HE])
    game(16)
    assert absence(client) is None


def test_an_unknown_game_of_another_team(client, game):
    game(10, [HE])
    game(12, None, home=DENVER)
    game(14)
    assert absence(client) == (1, 14, 10)


def test_a_game_that_was_just_over_does_not_count_yet(client, game, clock):
    """We read how it went within minutes, and don't guess until then."""
    game(10, [HE])
    game(12)
    game(24, None)
    assert absence(client) == (1, 12, 10)
    clock.time = evening(25, 18)
    assert absence(client) == (1, 12, 10)
    clock.time = evening(25, 19)
    assert absence(client) is None


# Trades


def test_traded_while_out(client, game, move):
    """New York's games before, and Boston's after it."""
    game(8, [HE], home=NEW_YORK)
    game(9)  # Boston's, before he came
    game(10, home=NEW_YORK)
    game(12, home=NEW_YORK)
    move(NEW_YORK, BOSTON, evening(13))
    game(14, home=NEW_YORK)  # after he left
    game(15)
    game(17)
    assert absence(client) == (4, 10, 8)


def test_both_teams_on_the_day_of_the_trade_are_one_evening(client, game, move):
    game(8, [HE], home=NEW_YORK)
    game(13, home=NEW_YORK, hour=15)
    move(NEW_YORK, BOSTON, evening(13, 17))
    game(13, home=DENVER, away=BOSTON, hour=21)
    game(15)
    assert absence(client) == (2, 13, 8)


def test_the_bench_of_the_former_team(client, game, move):
    game(8, [HE], home=NEW_YORK)
    game(10, home=NEW_YORK, benched=[HE])
    move(NEW_YORK, BOSTON, evening(11))
    game(12, benched=[HE])
    assert absence(client) == (0, None, 8)
    game(14)
    game(16, benched=[HE])
    assert absence(client) == (2, 14, 8)


def test_missed_before_the_trade_and_on_the_bench_after_it(client, game, move):
    game(8, [HE], home=NEW_YORK)
    game(10, home=NEW_YORK)
    move(NEW_YORK, BOSTON, evening(11))
    game(12, benched=[HE])
    assert absence(client) == (2, 10, 8)


def test_the_bench_of_a_team_we_did_not_know_of(client, game):
    game(8, [HE], home=NEW_YORK)
    game(9)
    game(10, home=NEW_YORK, benched=[HE])
    game(12)
    assert absence(client) == (1, 12, 8)


def test_his_new_team_played_later_on_the_evening_of_his_last_game(client, game):
    game(10, [HE], home=DENVER, hour=19)  # and we don't know of the trade
    game(10, hour=22)
    assert absence(client) == (0, None, 10)
    game(12)
    assert absence(client) == (1, 12, 10)


def test_two_trades(client, game, move):
    game(5, home=DENVER)
    move(DENVER, NEW_YORK, evening(6))
    game(7, home=DENVER)
    game(8, home=NEW_YORK)
    move(NEW_YORK, BOSTON, evening(9))
    game(10, home=NEW_YORK)
    game(11)
    assert absence(client) == (3, 5, None)


def test_between_two_teams_nobody_misses_a_game(client, game, move):
    game(8, [HE], home=NEW_YORK)
    move(NEW_YORK, BOSTON, evening(10), evening(11))
    game(10, home=NEW_YORK, hour=20)
    game(10, hour=20, away=DENVER)
    game(12)
    assert absence(client) == (1, 12, 8)


def test_a_trade_before_his_last_game(client, game, move):
    game(8, home=NEW_YORK)
    move(NEW_YORK, BOSTON, evening(9))
    game(10, [HE])
    game(12)
    game(14, home=NEW_YORK)
    assert absence(client) == (1, 12, 10)


def test_a_trade_we_do_not_know_the_time_of(client, game):
    game(8, home=NEW_YORK)
    game(9)
    game(10, [HE], home=NEW_YORK)
    game(12, home=NEW_YORK)
    game(14)
    assert absence(client) == (1, 14, 10)


@pytest.mark.parametrize("changes", [{"undone": True}, {"new": MIAMI}])
def test_moves_that_do_not_lead_here(client, game, move, changes):
    game(8, home=NEW_YORK)
    game(9, away=DENVER)
    new = changes.pop("new", BOSTON)
    move(NEW_YORK, new, evening(10), **changes)
    game(12, away=DENVER)
    assert absence(client) == (2, 9, None)


def test_one_query_for_a_whole_team(client, app, game, load):  # noqa: F811
    for day in range(1, 11):
        game(day, [HE])
    asked, counts = [], []

    def listener(*args):
        asked.append(args[2])

    for number in (1, 10):
        ids = [str(id_) for id_ in range(1, number + 1)]
        load(
            [roster(BOSTON, *(athlete(id_) for id_ in ids))],
            report=injuries(*(injury(id_) for id_ in ids)),
        )
        asked.clear()
        event.listen(app.state.engine, "before_cursor_execute", listener)
        assert len(players(client, BOSTON)) == number
        event.remove(app.state.engine, "before_cursor_execute", listener)
        counts.append(len(asked))
    assert counts[0] == counts[1]
    assert absence(client, "10") == (10, 1, None)


# Who was on the bench


def with_reasons(*reasons):
    """The real rows of players who didn't play, with these reasons."""
    payload = summary()
    (home,) = [box for box in payload["boxscore"]["players"] if box["team"]["id"] == HOME]
    home["statistics"][0]["athletes"] += [
        {
            "active": False,
            "starter": False,
            "didNotPlay": True,
            "reason": reason,
            "ejected": False,
            "stats": [],
            "athlete": {"id": str(100 + number), "displayName": "?"},
        }
        for number, reason in enumerate(reasons)
    ]
    return payload


def test_only_the_coachs_decision_is_the_bench():
    payload = with_reasons("COACH'S DECISION", "LEFT THIGH", "", None, "Coach’s Decision")
    assert parse_summary(payload, "g").benched == ["100", "104"]
    # It says so of somebody who played: the numbers are right.
    box = payload["boxscore"]["players"][0]["statistics"][0]["athletes"]
    box[0]["reason"] = "COACH'S DECISION"
    assert parse_summary(payload, "g").benched == ["100", "104"]


KEPT = ("read_at", "has_report", "periods", "home_best", "away_best", "events", "players")


@pytest.fixture
def old(db, espn, add_final):  # noqa: F811
    """A game that was read before the bench was kept."""

    def add(game_id="g", tipoff_at=TIPOFF, read_after=timedelta(hours=30)):
        add_final(game_id, tipoff_at)
        import_details(db, espn, game_id, game_id, tipoff_at + read_after)
        db.get(GameDetails, game_id).benched = None
        db.commit()

    return add


def kept(db, game_id="g"):
    row = db.get(GameDetails, game_id, populate_existing=True)
    found = copy.deepcopy([getattr(row, name) for name in KEPT])
    db.rollback()
    return found


def test_the_rest_stays_as_it_was(client, db, espn, old):  # noqa: F811
    old()
    before, shown = kept(db), recap(client)
    espn.answers["g"] = with_reasons("COACH'S DECISION")
    del espn.answers["g"]["plays"]
    espn.answers["g"]["article"] = {"type": "Recap", "story": "Other words."}
    import_benched(db, espn, "g", "g")
    assert db.get(GameDetails, "g", populate_existing=True).benched == ["100"]
    assert (kept(db), recap(client)) == (before, shown)


def test_nothing_is_lost_when_espn_does_not_answer(client, db, espn, old):  # noqa: F811
    old()
    before, shown = kept(db), recap(client)
    espn.broken = {"g"}
    with pytest.raises(EspnError):
        import_benched(db, espn, "g", "g")
    espn.broken = set()
    espn.answers["g"] = summary(((30, 20),) * 4)  # another score
    with pytest.raises(NoDetails):
        import_benched(db, espn, "g", "g")
    assert db.get(GameDetails, "g", populate_existing=True).benched is None
    assert (kept(db), recap(client)) == (before, shown)


@pytest.fixture
def refresher(app, espn, clock):  # noqa: F811
    clock.time = TIPOFF + timedelta(hours=60)
    return DetailsRefresher(app.state.session_factory, espn, clock, 10, 30)


def test_old_games_are_read_again_last_and_once(db, refresher, espn, old, add_final, clock):  # noqa: F811
    old("a", TIPOFF - timedelta(days=20))
    old("b", TIPOFF)
    old("c", TIPOFF - timedelta(days=10))
    add_final("never", TIPOFF - timedelta(days=30))
    before = kept(db, "a")
    assert run(refresher, espn) == ["never", "b", "c", "a"]
    assert kept(db, "a") == before
    clock.time += timedelta(days=3)
    assert run(refresher, espn) == []


def test_reading_again_does_not_wait_for_a_report_again(refresher, espn, old, clock):  # noqa: F811
    old(read_after=timedelta(hours=28))  # no report came
    espn.answers["g"] = summary()
    assert run(refresher, espn) == ["g"]
    for _ in range(40):
        clock.time += timedelta(hours=1)
        assert run(refresher, espn) == []


def test_a_broken_old_game_waits_longer_each_time(refresher, espn, old, clock):  # noqa: F811
    old("a")
    old("b", TIPOFF - timedelta(days=1))
    espn.broken = {"a"}
    assert run(refresher, espn) == ["a", "b"]
    assert run(refresher, espn) == []
    clock.time += timedelta(minutes=1)
    assert run(refresher, espn) == ["a"]
    clock.time += timedelta(minutes=1)
    assert run(refresher, espn) == []


def test_a_database_from_before(client, app, db, settings, clock, old):
    old()
    before = kept(db)
    db.close()
    app.state.engine.dispose()
    with closing(sqlite3.connect(settings.database_path)) as connection:
        connection.execute("ALTER TABLE game_details DROP COLUMN benched")
        connection.commit()
    for _ in range(2):
        with ContractClient(create_app(settings, clock)) as restarted:
            with restarted.app.state.session_factory() as session:
                assert kept(session) == before
                assert session.get(GameDetails, "g").benched is None
            restarted.cookies.update(client.cookies)
            assert recap(restarted)["games"][0]["details"]


# The sample


def test_the_sample_shows_absences_offline(client, db, clock):
    load_sample(db, clock)
    found = []
    for team_id in TEAM_IDS:
        for player in players(client, team_id).values():
            its = player["availability"]
            assert its["status"] == "out" or its["absence"] is None
            if its["status"] == "out":
                missed = its["absence"]
                found.append((missed["games_missed"], missed["last_played"] is not None))
                if player["averages"]:
                    assert missed["last_played"]
                else:
                    assert missed["last_played"] is None
    assert len(found) > 50
    assert {(1, True), (0, True)} <= set(found)
    assert any(missed == 2 and not played for missed, played in found)


# Teams of a career, and nicknames


def test_the_team_of_a_career_today(client, players_espn, on_roster, db, app):  # noqa: F811
    names = {team.name: TEAM_ID_OF_NAME.get(team.name) for team in career(DURANT).teams}
    assert names["Seattle SuperSonics"] == names["Oklahoma City Thunder"] == "25"
    assert set(FORMER_NAMES.values()) <= TEAM_IDS
    assert all(TEAM_ID_OF_NAME[name] == team_id for team_id, _, name in TEAMS)
    # As ESPN writes it on the page of Chris Paul.
    assert TEAM_ID_OF_NAME["NO/Oklahoma City Hornets"] == "3"


def test_nicknames():
    assert len(NICKNAMES) == 82
    assert all(player_id.isdecimal() for player_id in NICKNAMES)
    assert all(names and len(set(names)) == len(names) for names in NICKNAMES.values())
    assert NICKNAMES["4683021"] == ("Turbo",)
    assert NICKNAMES[LEBRON][0] == "King James"
    assert NICKNAMES[HARDEN] == ("The Beard",)
