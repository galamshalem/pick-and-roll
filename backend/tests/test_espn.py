import copy
import gzip
import json
from datetime import UTC, date, datetime, timedelta

import httpx2 as httpx
import pytest
from sqlalchemy import func, select

from app.espn import EspnClient, EspnError, __main__, scoreboard
from app.espn.scoreboard import import_games, import_month, month_name, parse_scoreboard, save_games
from app.models import Game, ImportRun, Pick
from app.records import Record, records_before
from tests.conftest import NOW, FakeClock, read_case


def event(status="STATUS_SCHEDULED", state="pre", completed=False, scores=("0", "0"), **changes):
    """The Christmas game, New York at home against San Antonio, before it started."""
    home, away = scores
    return {
        "id": "401909097",
        "date": "2026-12-25T17:00Z",
        "season": {"year": 2027, "type": 2},
        "status": {"type": {"name": status, "state": state, "completed": completed}},
        "competitions": [
            {
                "type": {"abbreviation": "STD"},
                "neutralSite": False,
                "notes": [],
                "competitors": [
                    {
                        "homeAway": "home",
                        "score": home,
                        "team": {"id": "18", "abbreviation": "NY", "displayName": "NY Knicks"},
                        "records": [{"type": "total", "summary": "15-15"}],
                    },
                    {
                        "homeAway": "away",
                        "score": away,
                        "team": {"id": "24", "abbreviation": "SA", "displayName": "SA Spurs"},
                        "records": [{"type": "total", "summary": "21-9"}],
                    },
                ],
            }
        ],
        **changes,
    }


def final(home="110", away="100", records=("16-15", "21-10"), **changes):
    game = event("STATUS_FINAL", "post", True, (home, away), **changes)
    for competitor, summary in zip(game["competitions"][0]["competitors"], records, strict=True):
        competitor["records"][0]["summary"] = summary
    return game


def save(db, *events, clock=None):
    games = parse_scoreboard({"events": list(events)})
    count = save_games(db, games, clock or FakeClock())
    db.commit()
    return count


def record(db, game, team_id):
    return records_before(db, [game.season])[game.id, team_id]


def only_game(db):
    return db.scalars(select(Game)).one()


def answers(*replies):
    """A client that gives these replies in turn, and the list of requests it got."""
    requests = []
    queue = list(replies)

    def handle(request):
        requests.append(request)
        reply = queue.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return reply

    return EspnClient(httpx.MockTransport(handle)), requests


# Reading one game


def test_scheduled_game(db):
    save(db, event())
    game = only_game(db)
    assert (game.id, game.status, game.season) == ("401909097", "scheduled", 2027)
    assert game.tipoff_at == datetime(2026, 12, 25, 17, 0, tzinfo=UTC)
    assert (game.home.abbreviation, game.away.name) == ("NY", "SA Spurs")
    assert (game.home_score, game.away_score, game.winner) == (None, None, None)  # not "0"
    assert record(db, game, "18") == Record(15, 15)


def test_live_game(db):
    save(db, event("STATUS_HALFTIME", "in", scores=("55", "0")))
    game = only_game(db)
    assert (game.status, game.home_score, game.away_score) == ("live", 55, 0)
    assert game.winner is None


@pytest.mark.parametrize(("scores", "winner"), [(("110", "100"), "home"), (("98", "100"), "away")])
def test_final_game(db, scores, winner):
    save(db, final(*scores))
    game = only_game(db)
    assert (game.status, game.winner) == ("final", winner)
    assert (game.home_score, game.away_score) == tuple(map(int, scores))


@pytest.mark.parametrize(
    ("name", "status"),
    [
        ("STATUS_POSTPONED", "postponed"),
        ("STATUS_CANCELED", "cancelled"),
        ("STATUS_CANCELLED", "cancelled"),
    ],
)
def test_games_not_played(db, name, status):
    save(db, event(name, "post"))
    game = only_game(db)
    assert (game.status, game.home_score, game.winner) == (status, None, None)


@pytest.mark.parametrize(
    "strange",
    [
        event("STATUS_ABANDONED", "post", scores=("50", "40")),
        event("STATUS_SOMETHING", "nap"),
        event("STATUS_FINAL", "post", True, ("100", "100")),  # no winner
        event("STATUS_FINAL", "post", True, ("", "")),
    ],
)
def test_unknown_status_changes_nothing(db, strange, caplog):
    assert save(db, strange) == 0
    assert db.scalar(select(Game)) is None
    save(db, event("STATUS_IN_PROGRESS", "in", scores=("50", "40")))
    save(db, strange)
    game = only_game(db)
    assert (game.status, game.home_score) == ("live", 50)
    assert "Unknown ESPN status" in caplog.text


def test_game_day_is_eastern(db):
    save(db, event(date="2026-12-26T03:30Z"))
    assert only_game(db).date == date(2026, 12, 25)


def test_neutral_site(db):
    save_games(db, parse_scoreboard(read_case("mexico-city")), FakeClock())
    game = only_game(db)
    assert game.neutral_site
    assert game.counts_for_record
    assert record(db, game, game.home_team_id) == Record(3, 6)  # ESPN says 3-7 with this loss
    assert record(db, game, game.away_team_id) == Record(4, 3)


@pytest.mark.parametrize("case", ["preseason", "all-star"])
def test_other_games_are_left_out(db, case):
    payload = read_case(case)
    assert payload["events"]
    assert save_games(db, parse_scoreboard(payload), FakeClock()) == 0
    assert db.scalar(select(Game)) is None


def test_broken_event_does_not_stop_the_others(db, caplog):
    broken = event(id="broken")
    del broken["competitions"][0]["competitors"][0]
    assert save(db, None, {}, broken, event()) == 1
    assert caplog.text.count("Skipped ESPN event") == 3


# Records from before the game


def test_history_in_the_database_matches_espn(db):
    """Two independent ways to the same numbers, on real games from opening night on."""
    games = parse_scoreboard(read_case("opening-week"))
    save_games(db, games, FakeClock())
    from_espn = {
        (game.espn_id, team.id): team.record for game in games for team in (game.home, game.away)
    }
    for row in db.scalars(select(Game)):
        row.espn_home_wins = row.espn_home_losses = None
        row.espn_away_wins = row.espn_away_losses = None
    db.flush()
    counted = records_before(db, [2027])
    assert counted == from_espn
    assert max(record.games for record in counted.values()) >= 2


def test_season_starts_from_zero(db):
    save(db, final(id="1", date="2026-04-10T23:00Z", season={"year": 2026, "type": 2}))
    save(db, event(id="2", date="2026-10-20T23:00Z"))
    first = db.get(Game, "2")
    for side in ("home", "away"):
        setattr(first, f"espn_{side}_wins", None)
        setattr(first, f"espn_{side}_losses", None)
    db.commit()
    assert record(db, first, "18") == Record(0, 0)


def test_missing_history_uses_espn_and_later_results(db):
    save(db, final(id="1", date="2026-12-20T17:00Z"))
    later = event(id="2")
    later["competitions"][0]["competitors"][0]["records"] = []
    save(db, later)
    assert record(db, db.get(Game, "1"), "18") == Record(15, 15)
    assert record(db, db.get(Game, "2"), "18") == Record(16, 15)


def test_record_when_espn_is_late(db):
    """ESPN can call a game final before it adds the game to the records."""
    save(db, event())
    late = final(records=("15-15", "21-9"))
    save(db, late)
    save(db, late)
    assert record(db, only_game(db), "18") == Record(15, 15)
    save(db, final())
    assert record(db, only_game(db), "18") == Record(15, 15)
    assert record(db, only_game(db), "24") == Record(21, 9)


def test_corrected_result(db):
    save(db, final("110", "100", ("16-15", "21-10")))
    save(db, final("110", "111", ("15-16", "22-9")))
    game = only_game(db)
    assert (game.winner, game.away_score) == ("away", 111)
    assert record(db, game, "18") == Record(15, 15)


def test_cup_final_does_not_count(db):
    save_games(db, parse_scoreboard(read_case("cup-final")), FakeClock())
    cup_final = only_game(db)
    assert (cup_final.status, cup_final.winner) == ("final", "home")
    save(db, event())
    christmas = db.get(Game, "401909097")
    christmas.espn_away_wins = christmas.espn_away_losses = None
    db.commit()
    assert record(db, christmas, "24") == Record(0, 0)


def test_playoffs_show_the_regular_season_record(db):
    save_games(db, parse_scoreboard(read_case("playoffs")), FakeClock())
    cleveland = db.get(Game, "401869187")
    assert cleveland.status == "final"
    assert record(db, cleveland, cleveland.home_team_id) == Record(52, 30)
    assert record(db, cleveland, cleveland.away_team_id) == Record(46, 36)


# Postponed games. ESPN gives the makeup game a new id.

GAME, MAKEUP = "401810384", "401850920"  # Miami at Chicago, Jan 8 and Jan 29


def postponed_events():
    return {game["id"]: game for game in read_case("postponed")["events"]}


def before_postponement():
    game = copy.deepcopy(postponed_events()[GAME])
    game["status"]["type"] = {"name": "STATUS_SCHEDULED", "state": "pre", "completed": False}
    game["competitions"][0]["notes"] = []
    for competitor in game["competitions"][0]["competitors"]:
        competitor["records"][0]["summary"] = "20-17"  # the saved answer has April's
    return game


def test_makeup_game_keeps_the_original_and_its_picks(client, clock, db):
    clock.time = datetime(2026, 1, 8, 12, 0, tzinfo=UTC)
    save(db, before_postponement(), clock=clock)
    assert client.post(f"/api/games/{GAME}/pick", json={"side": "away"}).status_code == 201

    events = postponed_events()
    save(db, events[GAME], clock=clock)
    game = client.get(f"/api/games/{GAME}").json()
    assert (game["status"], game["date"]) == ("postponed", "2026-01-08")
    assert game["pick"]["result"] == "pending"

    save(db, events[MAKEUP], clock=clock)
    save(db, events[GAME], events[MAKEUP])  # both stay in ESPN's list; order must not matter
    save(db, events[GAME], clock=clock)
    game = client.get(f"/api/games/{GAME}").json()
    assert (game["status"], game["date"]) == ("final", "2026-01-29")
    assert (game["home_score"], game["away_score"], game["winner"]) == (113, 116, "away")
    assert (game["pick"]["result"], game["pick"]["points"]["total"]) == ("correct", 10)
    assert (game["away"]["wins"], game["away"]["losses"]) == (25, 23)
    assert client.get("/api/games", params={"date": "2026-01-08"}).json()["games"] == []
    assert db.get(Game, MAKEUP) is None


def test_whole_month_joins_only_the_right_games(db):
    save_games(db, parse_scoreboard(read_case("postponed")), FakeClock())
    rows = {game.id: (game.espn_id, game.status) for game in db.scalars(select(Game))}
    assert rows == {
        GAME: (MAKEUP, "final"),
        "401810499": ("401857824", "final"),  # Golden State at Minnesota, Jan 24 to 25
        "401810518": ("401810518", "final"),  # the same teams again on Jan 26
    }


def test_makeup_saved_before_the_note_is_joined_later(db):
    makeup = postponed_events()[MAKEUP]
    unexplained = copy.deepcopy(makeup)
    unexplained["competitions"][0]["notes"] = []
    save(db, postponed_events()[GAME], unexplained)
    assert db.scalar(select(func.count(Game.id))) == 2
    save(db, makeup)
    assert only_game(db).id == GAME


def test_makeup_with_its_own_picks_is_kept(client, db, caplog):
    makeup = postponed_events()[MAKEUP]
    unexplained = copy.deepcopy(makeup)
    unexplained["competitions"][0]["notes"] = []
    save(db, postponed_events()[GAME], unexplained)
    db.add(Pick(user_id=1, game_id=MAKEUP, side="home", locked_at=NOW))
    db.commit()
    save(db, makeup)
    assert db.scalar(select(func.count(Game.id))) == 2
    assert "both are in use" in caplog.text


def test_todays_record_is_not_used_for_a_postponed_game(db):
    save(db, postponed_events()[GAME])
    assert record(db, only_game(db), "4") == Record(0, 0)  # ESPN sends 31-51, from April


# Fetching


def test_day_and_month_requests(db):
    client, requests = answers(
        httpx.Response(200, json={"events": [event()]}), httpx.Response(200, json={"events": []})
    )
    assert import_games(db, client, "20261225", FakeClock()) == 1
    assert import_games(db, client, "202612", FakeClock()) == 0
    assert dict(requests[0].url.params) == {"dates": "20261225"}
    assert dict(requests[1].url.params) == {"dates": "202612", "limit": "300"}
    assert db.scalar(select(func.count(Game.id))) == 1


def test_gzip(db):
    body = gzip.compress(json.dumps({"events": [event()]}).encode())
    client, _ = answers(httpx.Response(200, content=body, headers={"content-encoding": "gzip"}))
    assert import_games(db, client, "20261225", FakeClock()) == 1


@pytest.mark.parametrize(
    "reply",
    [
        httpx.ConnectError("no network"),
        httpx.ReadTimeout("slow"),
        httpx.Response(500),
        httpx.Response(302, headers={"location": "https://example.com"}),
        httpx.Response(200, text="<html>"),
        httpx.Response(200, json=[]),
        httpx.Response(200, json={"events": None}),
    ],
)
def test_failure_keeps_saved_games(db, reply):
    save(db, event())
    client, _ = answers(reply)
    with pytest.raises(EspnError):
        import_games(db, client, "20261225", FakeClock())
    assert only_game(db).status == "scheduled"


def test_import_is_all_or_nothing(db, monkeypatch):
    client, _ = answers(httpx.Response(200, json={"events": [event(), event(id="2")]}))
    calls = []

    def fail_second(*args):
        calls.append(args)
        if len(calls) > 2:
            raise RuntimeError("disk full")

    monkeypatch.setattr(scoreboard, "_save_record", fail_second)
    with pytest.raises(RuntimeError):
        import_games(db, client, "20261225", FakeClock())
    assert db.scalar(select(Game)) is None


# The command


def test_command(tmp_path, monkeypatch, capsys):
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "new" / "games.db"))
    monkeypatch.setattr(__main__.time, "sleep", lambda _: None)
    client, requests = answers(httpx.Response(200, json={"events": [event()]}), httpx.Response(503))
    assert __main__.main(["2026-12-25", "2026-11"], client) == 1
    output = capsys.readouterr()
    assert "Saved 20261225: 1 games" in output.out
    assert "202611" in output.err
    assert len(requests) == 2


@pytest.mark.parametrize("text", ["2026", "2026-13", "2026-02-30", "today", "20261225"])
def test_command_checks_dates(text):
    with pytest.raises(SystemExit):
        __main__.main([text], answers()[0])


def test_live_then_final_updates_the_same_game(db):
    save(db, event())
    save(db, event("STATUS_IN_PROGRESS", "in", scores=("10", "12")))
    save(db, final(), final())
    assert only_game(db).status == "final"
    assert only_game(db).tipoff_at - NOW == timedelta(hours=2)


# Whole months, which the bot must be able to trust


def broken_event(state="post", season_type=2):
    broken = event(id="broken", season={"year": 2027, "type": season_type})
    broken["status"]["type"]["state"] = state
    del broken["competitions"]
    return broken


@pytest.mark.parametrize(
    "harmless", [broken_event("pre"), broken_event(season_type=1), final(id="ok")]
)
def test_complete_month(db, harmless):
    client, _ = answers(httpx.Response(200, json={"events": [event(), harmless]}))
    import_month(db, client, "202612", FakeClock())
    assert db.get(ImportRun, month_name("202612")).succeeded_at == NOW


@pytest.mark.parametrize(
    "problem",
    [broken_event(), None, event("STATUS_ABANDONED", "post", id="strange")],
)
def test_incomplete_month_is_saved_but_not_marked(db, problem):
    client, _ = answers(httpx.Response(200, json={"events": [event(), problem]}))
    with pytest.raises(EspnError, match="not complete"):
        import_month(db, client, "202612", FakeClock())
    assert only_game(db).id == "401909097"
    assert db.get(ImportRun, month_name("202612")) is None


def test_empty_or_cut_off_month_is_not_marked(db):
    many = [event(id=str(number)) for number in range(300)]
    client, _ = answers(*(httpx.Response(200, json={"events": e}) for e in ([], many, [])))
    for _ in range(2):
        with pytest.raises(EspnError):
            import_month(db, client, "202612", FakeClock())
    assert import_month(db, client, "202608", FakeClock()) == 0  # there are no games in the summer


# Games without a known time


def without_time(**changes):
    game = event(**changes)
    game["competitions"][0]["timeValid"] = False
    return game


def test_a_new_game_without_a_time_waits_for_one(db, clock):
    assert save(db, without_time(), clock=clock) == 0
    assert db.scalar(select(func.count(Game.id))) == 0
    assert save(db, event(), clock=clock) == 1


def test_a_placeholder_time_never_closes_a_game(client, db, clock):
    save(db, event(), clock=clock)
    game = only_game(db)
    assert client.post(f"/api/games/{game.id}/pick", json={"side": "home"}).status_code == 201
    save(db, without_time(date="2026-12-24T05:00Z"), clock=clock)
    clock.time += timedelta(days=3)
    seen = client.get(f"/api/games/{game.id}").json()
    assert (seen["status"], seen["picks_open"], seen["revealed"]) == ("postponed", False, False)
    save(db, event(date="2027-01-05T00:00Z"), clock=clock)
    seen = client.get(f"/api/games/{game.id}").json()
    assert (seen["status"], seen["picks_open"], seen["revealed"]) == ("scheduled", True, False)
    assert seen["pick"]["side"] == "home"


def test_a_game_that_has_started_stays_closed_without_a_time(client, db, clock):
    save(db, event(), clock=clock)
    clock.time += timedelta(hours=2)
    save(db, without_time(), clock=clock)
    assert client.get("/api/games/401909097").json()["revealed"]


def test_a_game_that_is_played_needs_no_known_time(db):
    game = final()
    game["competitions"][0]["timeValid"] = False
    assert save(db, game) == 1
    assert only_game(db).status == "final"


def test_a_game_without_two_known_teams_stays_out(db):
    game = event()
    game["competitions"][0]["competitors"][0]["team"]["id"] = "-1"
    assert save(db, game) == 0


def test_a_month_with_a_game_without_a_time_is_complete(db, clock):
    client, _ = answers(httpx.Response(200, json={"events": [event(), without_time(id="2")]}))
    assert import_month(db, client, "202612", clock) == 1
    assert db.get(ImportRun, month_name("202612"))
