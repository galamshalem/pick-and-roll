import copy
from datetime import UTC, date, datetime, timedelta

import httpx2 as httpx
import pytest
from sqlalchemy import event, select

from app.espn import EspnClient, EspnError, __main__
from app.espn.saving import mark_done
from app.espn.teams import (
    import_averages,
    import_injuries,
    import_roster,
    parse_averages,
    parse_injuries,
    parse_roster,
    save_averages,
    save_injuries,
    save_roster,
)
from app.models import Injury, RosterPlayer, SeasonAverages
from app.nba import TEAMS, season_of
from app.sample import load_sample
from tests.conftest import NOW, read_teams
from tests.test_games import logo

KNICKS, SPURS = "18", "24"
UNKNOWN = {
    "status": "unknown",
    "reason": None,
    "expected_return": None,
    "updated_at": None,
    "absence": None,
}
AVAILABLE = {**UNKNOWN, "status": "available"}


def athlete(player_id, name="Test Player", jersey="1", position="G"):
    return {
        "id": player_id,
        "displayName": name,
        "jersey": jersey,
        "position": {"abbreviation": position},
        "status": {"name": "Active"},
    }


def roster(team_id, *athletes):
    return {"team": {"id": team_id}, "athletes": list(athletes)}


def injury(player_id, status="Out", updated="2026-12-24T01:36Z", **details):
    details = {"type": "Groin", "side": "Left", "returnDate": "2026-12-26", **details}
    return {
        "status": status,
        "date": updated,
        "longComment": "WRITTEN BY ESPN",
        "shortComment": "WRITTEN BY ESPN",
        "athlete": {
            "displayName": "Somebody",
            "links": [
                {"href": f"https://www.espn.com/nba/player/_/id/{player_id}/some-body"},
                {"href": f"https://www.espn.com/nba/player/stats/_/id/{player_id}/some-body"},
                {
                    "href": f"sportscenter://x-callback-url/showClubhouse?uid=s:40~l:46~a:{player_id}"
                },
            ],
        },
        "details": details,
    }


def injuries(*entries):
    return {"injuries": [{"displayName": "A team", "injuries": list(entries)}]}


GENERAL = {"gamesPlayed": 20.0, "avgMinutes": 30.04, "avgRebounds": 5.0}
OFFENSIVE = {
    "avgPoints": 20.0,
    "avgAssists": 4.0,
    "fieldGoalPct": 45.678,
    "fieldGoalsAttempted": 300.0,
    "threePointFieldGoalPct": 0.0,
    "threePointFieldGoalsAttempted": 10.0,
    "freeThrowPct": 0.0,
    "freeThrowsAttempted": 0.0,
}
DEFENSIVE = {"avgSteals": 1.0, "avgBlocks": 0.5}


def averages(*players, season=2027):
    """`players` are (id, {stat: value}) pairs."""
    defaults = {"general": GENERAL, "offensive": OFFENSIVE, "defensive": DEFENSIVE}
    return {
        "requestedSeason": {"year": season},
        "pagination": {"count": len(players)},
        "categories": [{"name": key, "names": list(stats)} for key, stats in defaults.items()],
        "athletes": [
            {
                "athlete": {"id": player_id},
                "categories": [
                    {"name": key, "values": [changes.get(s, value) for s, value in stats.items()]}
                    for key, stats in defaults.items()
                ],
            }
            for player_id, changes in players
        ],
    }


@pytest.fixture
def load(db):
    """Save answers as if they had just been imported."""

    def run(rosters=None, stats=None, report=None, now=NOW):
        for payload in rosters or []:
            team_id = payload["team"]["id"]
            save_roster(db, team_id, parse_roster(payload, team_id), now)
        if stats:
            save_averages(db, 2027, parse_averages(stats, 2027), now)
        if report:
            save_injuries(db, parse_injuries(report), now)
        db.commit()

    return run


def page(client, team_id=KNICKS):
    return client.get(f"/api/teams/{team_id}").json()


def players(client, team_id=KNICKS):
    return {player["id"]: player for player in page(client, team_id)["players"]}


# The list


# Written out by hand, in alphabetical order of the full names.
EAST = [
    *("ATL", "BOS", "BKN", "CHA", "CHI", "CLE", "DET", "IND"),
    *("MIA", "MIL", "NY", "ORL", "PHI", "TOR", "WSH"),
]
WEST = [
    *("DAL", "DEN", "GS", "HOU", "LAC", "LAL", "MEM", "MIN"),
    *("NO", "OKC", "PHX", "POR", "SAC", "SA", "UTAH"),
]


def standings(client, conference):
    """(place, team, wins, losses) of the teams that have played, in the order of the answer."""
    return [
        (team["rank"], team["abbreviation"], team["wins"], team["losses"])
        for team in client.get("/api/teams").json()
        if team["conference"] == conference and team["wins"] + team["losses"]
    ]


@pytest.fixture
def play(add_game):
    """Finished games that give a team this record, against a team of the other conference."""

    def add(team_id, wins, losses, opponent):
        for number in range(wins + losses):
            add_game(
                hours=-100 - number,
                home_team_id=team_id,
                away_team_id=opponent,
                status="final",
                winner="home" if number < wins else "away",
            )

    return add


def test_all_teams_without_any_import(client):
    """At the start of a season everyone shares the first place, in alphabetical order."""
    teams = client.get("/api/teams").json()
    assert [(team["conference"], team["abbreviation"]) for team in teams] == [
        *(("east", team) for team in EAST),
        *(("west", team) for team in WEST),
    ]
    assert {(team["rank"], team["wins"], team["losses"]) for team in teams} == {(1, 0, 0)}
    assert teams[0] == {
        "id": "1",
        "abbreviation": "ATL",
        "name": "Atlanta Hawks",
        "logo_url": logo("atl"),
        "conference": "east",
        "rank": 1,
        "wins": 0,
        "losses": 0,
    }
    assert [team["logo_url"] for team in teams] == [
        logo(team["abbreviation"].lower()) for team in teams
    ]
    assert len({team["logo_url"] for team in teams}) == 30


def test_scheduled_games_and_last_season_do_not_rank(client, add_game):
    add_game(hours=-9000, season=2026, status="final", winner="home")
    add_game(hours=20)
    teams = client.get("/api/teams").json()
    assert {(team["rank"], team["wins"], team["losses"]) for team in teams} == {(1, 0, 0)}


def test_equal_percentages_share_a_place(client, play):
    """10-5 and 12-6 are equal, although the teams played a different number of games."""
    play("18", 12, 6, opponent="24")  # New York
    play("2", 10, 5, opponent="24")  # Boston
    play("17", 3, 1, opponent="24")  # Brooklyn
    play("1", 1, 1, opponent="24")  # Atlanta
    play("30", 0, 2, opponent="24")  # Charlotte
    assert standings(client, "east") == [
        (1, "BKN", 3, 1),
        (2, "BOS", 10, 5),
        (2, "NY", 12, 6),
        (4, "ATL", 1, 1),
        (5, "CHA", 0, 2),
    ]
    # Not having played counts as 0, like having lost every game.
    teams = client.get("/api/teams").json()
    assert [team["rank"] for team in teams[:15]] == [1, 2, 2, 4] + [5] * 11
    # The places of the West don't depend on the East.
    assert standings(client, "west") == [(1, "SA", 15, 26)]
    assert [team["rank"] for team in teams[15:]] == [1] + [2] * 14


def test_a_new_result_changes_the_order(client, play, add_game, finish):
    play("18", 2, 1, opponent="24")
    play("2", 1, 1, opponent="24")
    game = add_game(hours=-1, status="live", home_team_id="2", away_team_id="18")
    assert standings(client, "east") == [(1, "NY", 2, 1), (2, "BOS", 1, 1)]
    finish(game, "home")
    assert standings(client, "east") == [(1, "BOS", 2, 1), (2, "NY", 2, 2)]
    finish(game, "away")  # a corrected result
    assert standings(client, "east") == [(1, "NY", 3, 1), (2, "BOS", 1, 2)]


@pytest.fixture
def beat(add_game):
    """One team beats another, with a score."""
    hours = iter(range(-300, 0))

    def add(winner, loser, points=10, **fields):
        scores = {"home_score": 100 + points, "away_score": 100, "status": "final"}
        return add_game(
            hours=next(hours), home_team_id=winner, away_team_id=loser, winner="home",
            **{**scores, **fields},
        )  # fmt: skip

    return add


def test_equal_teams_are_separated_by_the_rules_of_the_nba(client, beat):
    beat("2", "24", 30)  # Boston
    beat("18", "2", 1)  # New York beat Boston
    beat("24", "18", 30)
    assert standings(client, "east") == [(1, "NY", 1, 1), (2, "BOS", 1, 1)]


def test_a_game_that_does_not_count_breaks_no_tie(client, beat):
    """The Cup final, and last season."""
    beat("2", "24", 5)
    beat("18", "24", 5)
    beat("18", "2", counts_for_record=False)
    beat("18", "2", season=2026)
    assert standings(client, "east") == [(1, "BOS", 1, 0), (1, "NY", 1, 0)]


def test_ties_stay_when_a_part_of_the_season_is_missing(client, beat, add_game):
    beat("2", "24", 30)
    beat("18", "2", 1)
    beat("24", "18", 30)
    add_game(hours=5, home_team_id="13", espn_home_wins=9, espn_home_losses=1)
    assert standings(client, "east") == [(1, "BOS", 1, 1), (1, "NY", 1, 1)]


def test_same_records_as_the_team_pages(client, db, clock, add_game):
    """Also where ESPN's record replaces ours, and for games that don't count."""
    load_sample(db, clock)
    add_game(hours=-5, status="final", winner="home", espn_home_wins=40, espn_home_losses=20)
    add_game(hours=-4, status="final", winner="away", counts_for_record=False)
    teams = client.get("/api/teams").json()
    assert len({(team["wins"], team["losses"]) for team in teams}) > 10
    for team in teams:
        team_page = page(client, team["id"])
        assert (team["wins"], team["losses"]) == (team_page["wins"], team_page["losses"])
        # The page itself has no place or conference.
        assert set(team_page["team"]) == {"id", "abbreviation", "name", "logo_url"}


def test_the_games_are_read_once(client, db, clock):
    load_sample(db, clock)
    statements = []

    def record(_connection, _cursor, statement, *_):
        statements.append(statement)

    engine = db.get_bind()
    event.listen(engine, "before_cursor_execute", record)
    try:
        client.get("/api/teams")
    finally:
        event.remove(engine, "before_cursor_execute", record)
    # One finds the newest season, the other reads its games.
    assert sum("FROM games" in " ".join(text.split()) for text in statements) == 2


# All games of one team


def schedule(client, team_id=KNICKS):
    return client.get(f"/api/teams/{team_id}/games").json()


def test_all_games_of_a_team(client, add_game, finish):
    add_game(hours=900, id="march")
    add_game(hours=2, id="b", home_team_id="2", away_team_id=KNICKS)
    add_game(hours=2, id="a", home_team_id=KNICKS, away_team_id="2")
    finish(add_game(hours=-50, id="old"), "away")
    add_game(hours=-20, id="off", status="postponed")
    add_game(hours=3, id="others", home_team_id="2", away_team_id="13")
    add_game(hours=-9000, id="last season", season=2026, status="final", winner="home")
    found = schedule(client)
    assert found["team"] == page(client)["team"]
    assert [game["id"] for game in found["games"]] == ["old", "off", "a", "b", "march"]
    assert found["games"] == [
        client.get(f"/api/games/{game['id']}").json() for game in found["games"]
    ]
    assert [game["id"] for game in schedule(client, "13")["games"]] == ["others"]


def test_the_forecast_stays_hidden_in_the_schedule(client, add_game):
    for number in (1, 2):
        add_game(hours=number * 500, id=str(number), forecast=0.7)
    pick = client.post("/api/games/2/pick", json={"side": "home"})
    first, second = schedule(client)["games"]
    assert (first["bot"], first["pick"], first["picks_open"]) == (None, None, True)
    assert second == pick.json()
    assert second["bot"]["side"] == "home"


def test_a_team_without_games(client, make_client, add_game):
    empty = {"team": page(client)["team"], "games": [], "is_complete": False}
    assert schedule(client) == empty
    add_game(home_team_id="2", away_team_id="13")
    assert schedule(client) == empty
    assert client.get("/api/teams/31/games").status_code == 404


def test_schedule_needs_a_login(anonymous):
    assert anonymous.get(f"/api/teams/{KNICKS}/games").status_code == 401


def test_the_schedule_is_complete_with_all_seven_months(client, db, add_game):
    add_game()
    months = ["202610", "202611", "202612", "202701", "202702", "202703", "202704"]
    for month in ["202510", "202705", *months]:
        assert not schedule(client)["is_complete"]
        mark_done(db, f"games:{month}", NOW)
        db.commit()
    assert schedule(client)["is_complete"]


def test_the_schedule_needs_no_query_per_game(client, db, add_game):
    def queries():
        statements = []

        def record(_connection, _cursor, statement, *_):
            statements.append(statement)

        engine = db.get_bind()
        event.listen(engine, "before_cursor_execute", record)
        try:
            schedule(client)
        finally:
            event.remove(engine, "before_cursor_execute", record)
        return len(statements)

    add_game(forecast=0.6)
    before = queries()
    for number in range(20):
        opponent = TEAMS[number][0]
        if opponent != KNICKS:
            add_game(hours=number, home_team_id=KNICKS, away_team_id=opponent, forecast=0.6)
    assert queries() == before


# One team


def test_empty_team_page(client):
    assert page(client) == {
        "team": {
            "id": "18",
            "abbreviation": "NY",
            "name": "New York Knicks",
            "logo_url": logo("ny"),
        },
        "wins": 0,
        "losses": 0,
        "stats_updated_at": None,
        "injuries_updated_at": None,
        "players": [],
    }


def test_unknown_team(client):
    response = client.get("/api/teams/31")
    assert response.status_code == 404
    assert response.json()["code"] == "not_found"


def test_player(client, load):
    load(
        [roster(KNICKS, athlete("7", "Dana Test", "00", "G"))],
        averages(("7", {})),
        injuries(injury("7", "Day-To-Day")),
    )
    body = page(client)
    assert body["stats_updated_at"] == body["injuries_updated_at"] == "2026-12-25T15:00:00Z"
    assert body["players"] == [
        {
            "id": "7",
            "name": "Dana Test",
            "photo_url": (
                "https://a.espncdn.com/combiner/i?img=/i/headshots/nba/players/full/7.png&w=96&h=70"
            ),
            "jersey": "00",
            "position": "G",
            "averages": {
                "games": 20,
                "minutes": 30.0,
                "points": 20.0,
                "rebounds": 5.0,
                "assists": 4.0,
                "steals": 1.0,
                "blocks": 0.5,
                "field_goal_pct": 45.7,
                "three_point_pct": 0.0,  # tried and missed
                "free_throw_pct": None,  # never tried
            },
            "availability": {
                "status": "questionable",
                "reason": "Left groin",
                "expected_return": "2026-12-26",
                "updated_at": "2026-12-24T01:36:00Z",
                "absence": None,
            },
        }
    ]


def test_players_are_ordered_by_points_then_name(client, load):
    load(
        [
            roster(
                KNICKS,
                athlete("1", "Zoe No Games"),
                athlete("2", "Adam No Games"),
                athlete("3", "Low"),
                athlete("4", "High"),
                athlete("5", "Also Low"),
                athlete("6", "Zero"),
            )
        ],
        averages(
            ("3", {"avgPoints": 5.0}),
            ("4", {"avgPoints": 30.0}),
            ("5", {"avgPoints": 5.0}),
            ("6", {"avgPoints": 0.0}),
        ),
    )
    names = [player["name"] for player in page(client)["players"]]
    assert names == ["High", "Also Low", "Low", "Zero", "Adam No Games", "Zoe No Games"]


def test_no_games_is_null_not_zeros(client, load):
    load([roster(KNICKS, athlete("1"), athlete("2"))], averages(("2", {"gamesPlayed": 0.0})))
    assert [player["averages"] for player in page(client)["players"]] == [None, None]


@pytest.mark.parametrize("missing", [None, ""])
def test_no_jersey_or_position(client, load, missing):
    load([roster(KNICKS, {**athlete("1", jersey=missing), "position": None})])
    player = players(client)["1"]
    assert (player["jersey"], player["position"]) == (None, None)


def test_numbers_are_found_by_name(client, load):
    """ESPN may change the order of its columns."""
    payload = averages(("7", {"avgPoints": 33.0, "avgAssists": 11.0}))
    for holder in (payload, payload["athletes"][0]):
        holder["categories"].reverse()
    for category in payload["categories"]:
        category["names"].reverse()
    for category in payload["athletes"][0]["categories"]:
        category["values"].reverse()
    load([roster(KNICKS, athlete("7"))], payload)
    found = players(client)["7"]["averages"]
    assert (found["points"], found["assists"], found["games"]) == (33.0, 11.0, 20)


# The record


def test_current_record(client, add_game):
    add_game(hours=-100, status="final", winner="home")
    add_game(hours=-75, status="final", winner="home")
    add_game(hours=-50, status="final", winner="away")
    add_game(hours=-25, status="final", winner="home", counts_for_record=False)
    add_game(hours=-1, status="live")
    add_game(hours=-9000, season=2026, status="final", winner="home")
    assert (page(client)["wins"], page(client)["losses"]) == (2, 1)
    assert (page(client, SPURS)["wins"], page(client, SPURS)["losses"]) == (1, 2)


def test_current_record_with_missing_history(client, add_game):
    add_game(hours=-5, status="final", winner="home", espn_home_wins=15, espn_home_losses=14)
    assert (page(client)["wins"], page(client)["losses"]) == (16, 14)


def test_new_season_starts_from_zero(client, add_game):
    add_game(hours=-9000, season=2026, status="final", winner="home")
    add_game(hours=20)
    assert (page(client)["wins"], page(client)["losses"]) == (0, 0)


# Availability


def test_unknown_until_a_report_has_loaded(client, load):
    load([roster(KNICKS, athlete("1"))])
    assert players(client)["1"]["availability"] == UNKNOWN
    load(report=injuries(injury("999")))
    assert players(client)["1"]["availability"] == AVAILABLE


@pytest.mark.parametrize(
    ("label", "status"),
    [
        ("Out", "out"),
        ("Day-To-Day", "questionable"),
        ("Suspension", "unknown"),
        ("Active", "unknown"),
        (None, "unknown"),
    ],
)
def test_status_labels(client, load, label, status):
    load([roster(KNICKS, athlete("1"))], report=injuries(injury("1", label)))
    assert players(client)["1"]["availability"]["status"] == status


GTD = {"fantasyStatus": {"description": "GTD", "abbreviation": "GTD"}}


def status(client, team_id=KNICKS):
    """The same on the team page and on the player's own page."""
    found = players(client, team_id)["1"]["availability"]
    assert client.get("/api/players/1").json()["availability"] == found
    return found["status"]


@pytest.fixture
def report(client, load, app):
    """What ESPN says about player 1 of New York."""
    app.state.careers.stop()  # asks ESPN nothing

    def run(label="Out", **details):
        load([roster(KNICKS, athlete("1"))], report=injuries(injury("1", label, **details)))
        return status(client)

    return run


def test_out_but_decided_just_before_the_game(client, report, add_game, clock):
    """Out of the last game, and may play in the next. Correct also between two imports."""
    add_game(hours=-1, status="live")
    add_game(hours=9)  # today, Dec 25
    add_game(tipoff_at=datetime(2026, 12, 29, 1, tzinfo=UTC), home_team_id="2", away_team_id=KNICKS)
    assert report(**GTD, returnDate="2026-12-25") == "questionable"
    assert report(**GTD, returnDate="2026-12-20") == "questionable"
    assert report(**GTD, returnDate="2026-12-28") == "out"  # not for the game of today
    clock.time += timedelta(hours=9)  # its tip-off: the next game is on the 28th in New York
    assert status(client) == "questionable"
    assert report(**GTD, returnDate="2026-12-29") == "out"


def test_only_the_games_of_the_own_team_count(client, report, load, add_game):
    add_game(hours=2, home_team_id="2", away_team_id="13")
    add_game(hours=2, status="postponed")
    add_game(hours=100)
    assert report(**GTD, returnDate="2026-12-29") == "questionable"
    load([roster("2", athlete("1"))])  # a trade
    assert status(client, "2") == "out"


@pytest.mark.parametrize(
    ("day", "expected"),
    [("2026-12-24", "questionable"), ("2026-12-25", "questionable"), ("2026-12-26", "out")],
)
def test_without_a_next_game_today_counts(report, day, expected):
    assert report(**GTD, returnDate=day) == expected


@pytest.mark.parametrize(
    "details",
    [
        {"fantasyStatus": {"abbreviation": "OUT"}},
        {"fantasyStatus": {"abbreviation": "OFS"}},
        {"fantasyStatus": {}},
        {"fantasyStatus": None},
        {"fantasyStatus": "GTD"},
        {},
        {**GTD, "returnDate": None},
        {**GTD, "returnDate": "soon"},
    ],
)
def test_out_stays_out(report, add_game, details):
    add_game(hours=100)
    assert report(**{"returnDate": "2026-12-20", **details}) == "out"


def test_a_game_time_decision_never_makes_someone_available(report):
    assert report("Day-To-Day", **GTD, returnDate="2027-02-01") == "questionable"
    assert report("Suspension", **GTD, returnDate="2026-12-01") == "unknown"


@pytest.mark.parametrize(
    ("details", "reason"),
    [
        ({"type": "Groin", "side": "Left"}, "Left groin"),
        ({"type": "Lower Leg", "side": "Right"}, "Right lower leg"),
        ({"type": "Achilles", "side": "Right"}, "Right Achilles"),
        ({"type": "Back", "side": None}, "Back"),
        ({"type": "Illness", "side": "Not Specified"}, "Illness"),
        ({"type": "Personal", "side": None}, "Personal"),
        ({"type": "Not Specified", "side": "Left"}, None),
        ({"type": None}, None),
    ],
)
def test_reason(details, reason):
    assert parse_injuries(injuries(injury("1", **details)))[0].reason == reason


def test_missing_details_and_bad_dates():
    entry = injury("1", updated="soon")
    entry["details"] = None
    (found,) = parse_injuries(injuries(entry))
    assert (found.reason, found.expected_return, found.updated_at) == (None, None, None)
    entry = injury("1", returnDate="in March")
    assert parse_injuries(injuries(entry))[0].expected_return is None


def test_espns_comments_are_not_kept(client, load):
    load([roster(KNICKS, athlete("1"))], report=injuries(injury("1")))
    assert "ESPN" not in client.get(f"/api/teams/{KNICKS}").text


def test_newest_entry_wins():
    old = injury("1", "Out", "2026-12-01T00:00Z")
    new = injury("1", "Day-To-Day", "2026-12-20T00:00Z")
    for entries in ((old, new), (new, old)):
        (found,) = parse_injuries(injuries(*entries))
        assert found.status == "questionable"


def test_recovered_player_is_available_again(client, load):
    load([roster(KNICKS, athlete("1"))], report=injuries(injury("1"), injury("2")))
    assert players(client)["1"]["availability"]["status"] == "out"
    load(report=injuries(injury("2")))
    assert players(client)["1"]["availability"] == AVAILABLE


# Moves between teams


@pytest.mark.parametrize("old_team_first", [True, False])
def test_traded_player(client, load, old_team_first):
    load(
        [roster(KNICKS, athlete("1"), athlete("2")), roster(SPURS, athlete("3"))],
        averages(("1", {}), ("2", {}), ("3", {})),
        injuries(injury("1")),
    )
    answers = [roster(KNICKS, athlete("2")), roster(SPURS, athlete("3"), athlete("1", jersey="9"))]
    load(answers if old_team_first else answers[::-1])
    assert set(players(client, KNICKS)) == {"2"}
    moved = players(client, SPURS)["1"]
    assert moved["jersey"] == "9"
    assert moved["averages"]["games"] == 20
    assert moved["availability"]["status"] == "out"


def test_released_player_disappears(client, load):
    load([roster(KNICKS, athlete("1"), athlete("2"))])
    load([roster(KNICKS, athlete("2"))])
    assert set(players(client)) == {"2"}


# Answers we don't trust


@pytest.mark.parametrize(
    "payload",
    [
        roster(KNICKS),
        roster(SPURS, athlete("1")),
        {"athletes": [athlete("1")]},
        roster(KNICKS, athlete("1"), {"displayName": "No Id"}),
        roster(KNICKS, athlete("one")),
        roster(KNICKS, None),
    ],
)
def test_bad_roster(payload):
    with pytest.raises(EspnError):
        parse_roster(payload, KNICKS)


def without_links():
    entry = injury("1")
    entry["athlete"]["links"] = []
    return entry


@pytest.mark.parametrize(
    "payload",
    [
        {"injuries": []},
        injuries(),
        injuries(injury("2"), without_links()),
        injuries(None),
        {"injuries": [{"displayName": "A team"}]},
    ],
)
def test_bad_injury_list(payload):
    with pytest.raises(EspnError):
        parse_injuries(payload)


def test_bad_averages():
    good = averages(("1", {}))
    parse_averages(good, 2027)
    wrong_season = averages(("1", {}), season=2026)
    cut_off = {**good, "pagination": {"count": 500}}
    renamed = copy.deepcopy(good)
    renamed["categories"][1]["names"][0] = "pointsPerGame"
    short = copy.deepcopy(good)
    short["athletes"][0]["categories"][0]["values"].pop()
    for payload in (wrong_season, cut_off, renamed, short, {**good, "categories": None}):
        with pytest.raises(EspnError):
            parse_averages(payload, 2027)


def test_empty_averages_only_before_the_season(db, add_game):
    assert save_averages(db, 2027, [], NOW) == 0
    add_game(hours=-5, status="final", winner="home")
    with pytest.raises(EspnError):
        save_averages(db, 2027, [], NOW)


def test_season_of():
    days = (date(2026, 9, 30), date(2026, 10, 1), date(2026, 12, 31), date(2027, 1, 1))
    assert [season_of(day) for day in days] == [2026, 2027, 2027, 2027]


# Importing


def client_answering(reply):
    requests = []

    def handle(request):
        requests.append(request)
        if isinstance(reply, Exception):
            raise reply
        return reply(request) if callable(reply) else reply

    return EspnClient(httpx.MockTransport(handle)), requests


def test_requests(db):
    payloads = {
        "injuries": injuries(injury("1")),
        "byathlete": averages(("1", {})),
        "roster": roster(KNICKS, athlete("1")),
    }
    espn, requests = client_answering(
        lambda request: httpx.Response(200, json=payloads[request.url.path.split("/")[-1]])
    )
    import_injuries(db, espn, NOW)
    import_averages(db, espn, NOW)
    import_roster(db, espn, KNICKS, NOW)
    assert requests[0].url.path.endswith("/nba/injuries")
    assert dict(requests[1].url.params) == {
        "limit": "1000", "season": "2027", "seasontype": "2", "isqualified": "false",
    }  # fmt: skip
    assert requests[2].url.path.endswith("/nba/teams/18/roster")


@pytest.mark.parametrize(
    "reply",
    [
        httpx.ConnectError("no network"),
        httpx.Response(500),
        httpx.Response(200, json={"injuries": [], "athletes": []}),
        httpx.Response(200, json={}),
    ],
)
def test_failure_keeps_the_old_data_and_its_time(client, load, db, reply):
    load([roster(KNICKS, athlete("1"))], averages(("1", {})), injuries(injury("1")))
    before = page(client)
    later = NOW + timedelta(hours=8)
    espn, _ = client_answering(reply)
    for run in (
        lambda: import_injuries(db, espn, later),
        lambda: import_averages(db, espn, later),
        lambda: import_roster(db, espn, KNICKS, later),
    ):
        with pytest.raises(EspnError):
            run()
    assert page(client) == before
    assert before["injuries_updated_at"] == "2026-12-25T15:00:00Z"


def test_database_failure_keeps_the_old_list(client, load, db, monkeypatch):
    load([roster(KNICKS, athlete("1"))], report=injuries(injury("1")))
    espn, _ = client_answering(httpx.Response(200, json=injuries(injury("2"))))

    def fail(*_args):
        raise RuntimeError("disk full")

    monkeypatch.setattr("app.espn.teams.mark_done", fail)
    with pytest.raises(RuntimeError):
        import_injuries(db, espn, NOW)
    assert players(client)["1"]["availability"]["status"] == "out"


def test_command(tmp_path, monkeypatch, capsys):
    monkeypatch.setenv("DATABASE_PATH", str(tmp_path / "teams.db"))
    monkeypatch.setattr(__main__.time, "sleep", lambda _: None)

    class FixedClock:
        def now(self):
            return NOW

    monkeypatch.setattr(__main__, "SystemClock", FixedClock)

    def reply(request):
        name = request.url.path.split("/")[-1]
        if name == "roster":
            team_id = request.url.path.split("/")[-2]
            if team_id == "2":
                return httpx.Response(503)
            return httpx.Response(200, json=read_teams("rosters")[team_id])
        return httpx.Response(200, json=read_teams({"byathlete": "averages"}.get(name, name)))

    espn, requests = client_answering(reply)
    assert __main__.main(["teams"], espn) == 1
    output = capsys.readouterr()
    assert "Saved injuries: 108 players" in output.out
    assert "Saved New York Knicks: 17 players" in output.out
    assert "roster of team 2" in output.err
    assert len(requests) == 32


def test_real_answers(client, load, db):
    """The trimmed sample, against what the source says about three players."""
    load(read_teams("rosters").values(), read_teams("averages"), read_teams("injuries"))
    assert db.scalar(select(RosterPlayer.team_id).where(RosterPlayer.id == "3934672")) == KNICKS
    atlanta = players(client, "1")
    assert atlanta["4397183"]["name"] == "Aaron Wiggins"
    assert atlanta["4397183"]["availability"] == {
        "status": "out",
        "reason": "Left Achilles",
        "expected_return": "2027-01-10",
        "updated_at": "2026-12-19T21:43:00Z",
        "absence": None,
    }
    assert players(client)["3934672"]["availability"] == AVAILABLE
    assert len(list(db.scalars(select(Injury)))) == 108
    assert len(list(db.scalars(select(SeasonAverages)))) == 504
    assert db.get(Injury, "4397183").updated_at == datetime(2026, 12, 19, 21, 43, tzinfo=UTC)
