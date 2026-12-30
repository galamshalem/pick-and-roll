"""How the games of a day went. All names, numbers and sentences here are made up."""

import copy
from contextlib import closing
from datetime import UTC, date, datetime, timedelta

import httpx2 as httpx
import pytest
from sqlalchemy import func, select

from app.backup import check, connect
from app.espn import EspnClient, EspnError
from app.espn.exits import exit_in_comment, exits_in_report
from app.espn.summaries import NoDetails, import_details, parse_summary
from app.espn.teams import import_injuries, parse_exits
from app.main import create_app
from app.models import ExitReport, Game, GameDetails, RosterPlayer
from app.refresh import DetailsRefresher
from app.sample import load_sample
from tests.conftest import NOW, ContractClient

HOUR = timedelta(hours=1)
MINUTE = timedelta(minutes=1)
TIPOFF = datetime(2026, 12, 25, 0, 0, tzinfo=UTC)  # Thursday evening, Dec 24, in New York
KEYS = [
    "points", "minutes", "fieldGoalsMade-fieldGoalsAttempted", "freeThrowsMade-freeThrowsAttempted",
    "rebounds", "assists", "turnovers", "steals", "blocks", "offensiveRebounds",
    "defensiveRebounds", "fouls", "plusMinus",
]  # fmt: skip
HOME, AWAY = "2", "13"
PLAYERS = {  # id: (team, name)
    "1": (HOME, "Aldo Homer"),
    "2": (HOME, "Ben Hill Jr."),
    "3": (HOME, "Cy Twin"),
    "4": (HOME, "Dan Bench"),  # did not play
    "11": (AWAY, "Al Way"),
    "12": (AWAY, "Bo Road"),
    "13": (AWAY, "Di Twin"),
}


def line(points=10, **changes):
    numbers = dict(
        points=points, minutes=30, fg="4-8", ft="2-2", rebounds=5, assists=2, turnovers=0, steals=0,
        blocks=0, oreb=0, dreb=5, fouls=0, plus="+3",
    )  # fmt: skip
    return [str(value) for value in (numbers | changes).values()]


def play(period, clock, home, away, type_id="92", player=None, team=None, scoring=True):
    found = {
        "type": {"id": type_id, "text": "?"},
        "period": {"number": period},
        "clock": {"displayValue": clock},
        "homeScore": home,
        "awayScore": away,
        "scoringPlay": scoring,
    }
    if player:
        found["participants"] = [{"athlete": {"id": player}}]
        team = PLAYERS[player][0] if player in PLAYERS else team
    if team:
        found["team"] = {"id": team}
    return found


def plays_for(periods):
    """Two points at a time (and one, if it is odd), first the home team's, in every period."""
    found, score = [], [0, 0]
    for number, points in enumerate(periods, 1):
        for side, player in ((0, "1"), (1, "11")):
            left = points[side]
            while left:
                step = min(2, left)
                left -= step
                score[side] += step
                found.append(play(number, "6:00", *score, player=player))
    return found


USUAL = ((25, 20),) * 4


def summary(periods=USUAL, *, story=None, plays=None, stats=None):
    totals = [sum(points) for points in zip(*periods, strict=True)]
    stats = {id_: line() for id_ in PLAYERS if id_ != "4"} | (stats or {})

    def team(side, team_id, index):
        return {
            "homeAway": side,
            "score": str(totals[index]),
            "linescores": [{"displayValue": str(points[index])} for points in periods],
            "team": {"id": team_id},
        }

    def box(team_id):
        rows = [
            {
                "athlete": {"id": id_, "displayName": name},
                "didNotPlay": id_ not in stats,
                "stats": stats.get(id_, []),
                "ejected": False,
            }
            for id_, (its, name) in PLAYERS.items()
            if its == team_id
        ]
        return {"team": {"id": team_id}, "statistics": [{"keys": list(KEYS), "athletes": rows}]}

    payload = {
        "header": {
            "id": "g",
            "competitions": [
                {
                    "date": "2026-12-25T00:00Z",
                    "status": {"type": {"completed": True}},
                    "competitors": [team("home", HOME, 0), team("away", AWAY, 1)],
                }
            ],
        },
        "boxscore": {"players": [box(AWAY), box(HOME)]},
        "plays": plays_for(periods) if plays is None else plays,
    }
    if story is not None:
        payload["article"] = {"type": "Recap", "story": story}
    return payload


def link(player_id, text=None):
    name = text or PLAYERS[player_id][1]
    return f'<a href="https://www.example.com/nba/player/_/id/{player_id}/x">{name}</a>'


def events(payload):
    """Without the empty fields."""
    return [
        {name: value for name, value in event.items() if value is not None}
        for event in parse_summary(payload, "g").events
    ]


# The parser


def test_periods_and_score():
    found = parse_summary(summary(((30, 20), (20, 30), (25, 25), (25, 25), (10, 8))), "g")
    assert found.periods[0] == {"home": 30, "away": 20}
    assert (len(found.periods), found.score) == (5, (110, 108))
    assert found.events[0]["overtimes"] == 1


def broken(change):
    payload = summary()
    change(payload, payload["header"]["competitions"][0])
    return payload


@pytest.mark.parametrize(
    "change",
    [
        lambda p, c: c["competitors"][0]["linescores"].pop(),
        lambda p, c: [team["linescores"].pop() for team in c["competitors"]],
        lambda p, c: c["competitors"][0].update(score="99"),
        lambda p, c: c["competitors"][0].pop("linescores"),
        lambda p, c: c["status"]["type"].update(completed=False),
        lambda p, c: p["header"].update(id="other"),
        lambda p, c: p.update(boxscore={}),
        lambda p, c: p["boxscore"]["players"].pop(),
        lambda p, c: p["boxscore"]["players"][0]["statistics"][0]["keys"].pop(),
    ],
)
def test_not_ready_or_unreadable(change):
    with pytest.raises(NoDetails):
        parse_summary(broken(change), "g")


def test_best_player_by_game_score_and_not_by_points():
    stats = {
        "1": line(28, fg="7-22", ft="12-14", turnovers=5),
        "2": line(24, fg="10-14", ft="2-2", assists=6, rebounds=9),
    }
    best = parse_summary(summary(stats=stats), "g").home_best
    assert best == {"id": "2", "name": "Ben Hill Jr.", "points": 24, "rebounds": 9, "assists": 6}


@pytest.mark.parametrize(
    ("change", "worth"),
    [
        ({"points": 11}, 1),
        ({"fg": "5-8"}, 0.4),
        ({"fg": "4-9"}, -0.7),
        ({"ft": "2-3"}, -0.4),
        ({"oreb": 1}, 0.7),
        ({"dreb": 6}, 0.3),
        ({"steals": 1}, 1),
        ({"assists": 3}, 0.7),
        ({"blocks": 1}, 0.7),
        ({"fouls": 1}, -0.4),
        ({"turnovers": 1}, -1),
    ],
)
def test_every_part_of_the_game_score(change, worth):
    from app.espn.summaries import _game_score, _numbers

    plain, changed = (_game_score(_numbers(KEYS, line(**its))) for its in ({}, change))
    assert changed - plain == round(10 * worth)


def test_equal_game_scores():
    """Then the most points, and then the lower id."""
    stats = {"3": line(11, turnovers=1)}
    assert parse_summary(summary(stats=stats), "g").home_best["id"] == "3"
    assert parse_summary(summary(), "g").home_best["id"] == "1"


def test_columns_are_found_by_name():
    payload = summary(stats={"2": line(40)})
    for team in payload["boxscore"]["players"]:
        table = team["statistics"][0]
        table["keys"] = table["keys"][::-1]
        for row in table["athletes"]:
            row["stats"] = row["stats"][::-1]
    assert parse_summary(payload, "g").home_best["points"] == 40


# Comebacks and late winners


@pytest.mark.parametrize(("behind", "expected"), [(14, []), (15, [15]), (22, [22])])
def test_comeback(behind, expected):
    periods = ((20, 20 + behind), (20, 20), (20, 20), (20 + behind + 1, 20))
    found = events(summary(periods, plays=alternating(periods)))
    assert [event["points"] for event in found if event["kind"] == "comeback"] == expected
    assert all(event["side"] == "home" for event in found)


def alternating(periods):
    """Both teams score in turn, so nobody is far ahead for a moment only."""
    found, score = [], [0, 0]
    for number, points in enumerate(periods, 1):
        left = list(points)
        while any(left):
            for side, player in ((0, "1"), (1, "11")):
                step = min(1, left[side])
                left[side] -= step
                score[side] += step
                if step:
                    found.append(play(number, "6:00", *score, player=player))
    return found


def test_the_loser_was_far_behind():
    periods = ((40, 20), (20, 20), (20, 20), (20, 39))
    assert events(summary(periods, plays=alternating(periods))) == []


EVEN = ((20, 20), (20, 20), (20, 20), (22, 20))


def ending(*last, periods=EVEN):
    """The game as in `periods`, with other plays for the last points."""
    before = [p for p in alternating(periods) if (p["homeScore"], p["awayScore"]) <= (80, 80)]
    return summary(periods, plays=[p for p in before if p["awayScore"] <= 80] + list(last))


@pytest.mark.parametrize(
    ("clock", "is_late"), [("10.0", True), ("0.3", True), ("10.1", False), ("1:05", False)]
)
def test_late_winner(clock, is_late):
    found = events(ending(play(4, clock, 82, 80, player="2")))
    expected = {
        "kind": "late_winner",
        "side": "home",
        "player": {"id": "2", "name": "Ben Hill Jr."},
        "period": 4,
        "clock": clock,
    }
    assert found == ([expected] if is_late else [])


def test_ahead_for_good_and_not_the_last_points():
    """Ahead with 20 seconds left, and free throws at the very end."""
    last = (play(4, "20.0", 81, 80, player="2"), play(4, "1.0", 82, 80, player="1"))
    assert events(ending(*last)) == []


def test_ahead_again_after_a_tie():
    periods = (*EVEN[:3], (23, 21))
    last = (
        play(4, "20.0", 81, 80, player="2"),
        play(4, "4.0", 81, 81, player="11"),
        play(4, "1.0", 83, 81, player="1"),
    )
    (found,) = events(ending(*last, periods=periods))
    assert (found["player"]["id"], found["clock"]) == ("1", "1.0")


def test_plays_out_of_order_or_missing():
    last = play(4, "1.0", 82, 80, player="1")
    payload = ending(last)
    payload["plays"].reverse()
    assert [event["kind"] for event in events(payload)] == ["late_winner"]
    payload["plays"] = [p for p in payload["plays"] if p["homeScore"] not in (39, 40, 41, 42)]
    assert events(payload) == []
    payload["plays"] = []
    assert events(payload) == []


@pytest.mark.parametrize("missing", [{(40, 40)}, {(n, n) for n in range(45, 49)}])
def test_a_missing_play_leaves_it_out(missing):
    """At the end of a period, or in the middle of one."""
    payload = ending(play(4, "1.0", 82, 80, player="1"))
    score = [(p["homeScore"], p["awayScore"]) for p in payload["plays"]]
    if len(missing) > 1:
        missing |= {(n + 1, n) for n in range(44, 49)}
    payload["plays"] = [
        p for p, its in zip(payload["plays"], score, strict=True) if its not in missing
    ]
    assert events(payload) == []


def test_the_last_points_of_a_period_are_missing():
    """The next points hide it: from 40-39 to 40-41 looks like one shot, but it was 40-40."""
    payload = ending(play(4, "1.0", 82, 80, player="1"))
    payload["plays"] = [
        p for p in payload["plays"] if (p["homeScore"], p["awayScore"]) not in ((40, 40), (41, 40))
    ]
    payload["plays"].append(play(3, "11:00", 40, 41, player="11"))
    assert events(payload) == []


def test_ahead_for_good_at_the_end_of_an_earlier_period():
    periods = ((20, 20), (20, 20), (22, 20), (22, 20))
    plays = [p for p in alternating(periods) if p["homeScore"] not in (61, 62)]
    plays = [p for p in plays if p["period"]["number"] != 4]
    plays.append(play(3, "2.0", 60, 60, player="11"))
    plays.append(play(3, "1.0", 62, 60, player="1"))
    plays += [play(4, "9:00", 62 + n, 60 + m, player="1") for n, m in climb(22, 20)]
    assert events(summary(periods, plays=plays)) == []


def climb(home, away):
    for number in range(1, max(home, away) + 1):
        yield min(number, home), min(number - 1, away)
        yield min(number, home), min(number, away)


STRANGE = [
    {"homeScore": None},
    {"awayScore": "?"},
    {"homeScore": 500},
    {"clock": None},
    {"type": None, "homeScore": None},
]


@pytest.mark.parametrize("change", [*STRANGE, "missing", "no play"])
def test_one_strange_play_does_not_cost_the_rest(change):
    """Only a comeback or late winner is left out."""
    payload = ending(play(4, "1.0", 82, 80, player="1"))
    payload["plays"].append(play(3, "2:35", 60, 60, "32", "12", scoring=False))
    if change == "missing":
        del payload["plays"][30]["homeScore"]
    elif change == "no play":
        payload["plays"][30] = None
    else:
        payload["plays"][30].update(change)
    found = parse_summary(payload, "g")
    assert (found.score, found.home_best["id"]) == ((82, 80), "1")
    assert "flagrant_foul" in [event["kind"] for event in found.events]
    if change != {"clock": None}:  # that one still has its score
        assert "late_winner" not in [event["kind"] for event in found.events]


def test_a_winning_shot_without_a_time():
    payload = ending(play(4, "1.0", 82, 80, player="1"))
    payload["plays"][-1]["clock"] = None
    assert parse_summary(payload, "g").score == (82, 80)
    assert events(payload) == []


def test_a_strange_call_is_left_out():
    payload = summary()
    payload["plays"] += [
        play(3, "?", 60, 60, "32", "12", scoring=False),
        play(3, "2:35", 60, 60, "32", "11", scoring=False),
    ]
    assert [event["player"]["id"] for event in events(payload)] == ["11"]


# Calls


def test_ejections_and_flagrant_fouls():
    payload = summary()
    payload["plays"] += [
        play(3, "2:35", 60, 60, "32", "12", scoring=False),
        play(3, "2:35", 60, 60, "104", "1"),  # the free throw after it
        play(2, "0.8", 40, 40, "33", "1", scoring=False),
        play(2, "0.8", 40, 40, "517", "1", scoring=False),
        play(2, "11:00", 30, 30, "517", team=AWAY, scoring=False),  # a coach
    ]
    assert [
        (e["kind"], e["side"], e.get("player", {}).get("id"), e["clock"]) for e in events(payload)
    ] == [
        ("ejection", "away", None, "11:00"),
        ("ejection", "home", "1", "0.8"),
        ("flagrant_foul", "home", "1", "0.8"),
        ("flagrant_foul", "away", "12", "2:35"),
    ]


def test_ejected_only_in_the_box_score():
    payload = summary()
    payload["boxscore"]["players"][0]["statistics"][0]["athletes"][0]["ejected"] = True
    assert events(payload) == [
        {"kind": "ejection", "side": "away", "player": {"id": "11", "name": "Al Way"}}
    ]


# The report. Thursday's game.

HOMER, HILL, BENCH, WAY, ROAD = (link(id_) for id_ in ("1", "2", "4", "11", "12"))
THURSDAY = date(2026, 12, 24)


@pytest.mark.parametrize(
    ("story", "expected"),
    [
        (f"{HOMER} left the game with a sprained left ankle.", {"1": "left ankle"}),
        (f"{HOMER} left in the first quarter with right hip soreness.", {"1": "right hip"}),
        (f"{HOMER} left 33 seconds into the game with an ankle injury.", {"1": "ankle"}),
        (f"{HOMER} exited in the third with a bruised right quadriceps.", {"1": "right quad"}),
        (f"{HOMER} had 10 points before leaving the game with a knee injury.", {"1": "knee"}),
        (f"{HOMER} scored 24 before departing midway through with a sore calf.", {"1": "calf"}),
        (f"{HOMER} left the game because of migraines.", {"1": "migraine"}),
        (f"{HOMER} left Thursday's game with a wrist injury.", {"1": "wrist"}),
        (f"{HOMER} was injured and left the game.", {"1": None}),
        (f"{HOMER} hurt his back and did not return.", {"1": "back"}),
        (
            f"Center {HOMER}, one of the best, left the game after taking an elbow to the head on"
            f" a rebound from {WAY} and did not return.",
            {"1": "head"},
        ),
        (
            f"{HOMER} left with an ankle injury after landing on the foot of {WAY} and did not"
            " return.",
            {"1": "ankle"},
        ),
        # Linked once, and then only the last name.
        (f"{HOMER} scored 20.\n\nHomer left the game with an illness.", {"1": "illness"}),
        (f"{WAY} scored 20 points and Homer left the game with a sore knee.", {"1": "knee"}),
        ("Without " + link("2", "Ben Hill Jr") + "., who left with a sore toe.", {"2": "toe"}),
        (f"{WAY} scored 9 and {ROAD}, a rookie, left the game with a sore toe.", {"12": "toe"}),
        (f"{HOMER} left with a sore toe and {WAY} exited ill.", {"1": "toe", "11": None}),
        ("Homer&rsquo;s night ended early. Homer left the game with a sore toe.", {"1": "toe"}),
        # Not hurt, or not gone.
        (f"{HOMER} didn't leave the game after he hurt his arm.", {}),
        (f"{HOMER} injured his arm but never left the game.", {}),
        (f"{HOMER} was ejected and left the game, a day after his knee injury.", {}),
        (f"{HOMER} fouled out and left the game with a sore knee.", {}),
        (f"{HOMER} left the game early for personal reasons.", {}),
        (f"{HOMER} hurt his left ankle.", {}),
        (f"{HOMER} scored with 1:02 left in the game despite a sore ankle.", {}),
        (f"{HOMER} hit a 3 from the left corner with 7 seconds left after an injury.", {}),
        (f"{HOMER} left the game with a sore toe but returned in the fourth.", {}),
        (f"{HOMER} returned after leaving the game with a sore toe.", {}),
        (f"{HOMER} left the game with a sore toe. He came back in the fourth.", {}),
        (f"{HOMER} left the game with a sore toe. They led when Homer returned to the game.", {}),
        # Another game.
        (f"{HOMER} left Tuesday's game with a sore toe.", {}),
        (f"{HOMER} had 20 points after he left with a sore toe last week.", {}),
        (f"{HOMER} has not played since leaving the game on Dec. 14 with a sprained ankle.", {}),
        (f"{BENCH} left the game with a sore toe.", {}),  # didn't play
        (link("99", "Not Here") + " left the game with a sore toe.", {}),
        # Not clear who.
        ("Twin left the game with a sore toe.", {}),
        ("He left the game with a sore toe.", {}),
        (f"{HOMER}'s teammate left the game with a sore toe.", {}),
        (f"{HOMER} was hit by {WAY} and left the game with a sore toe.", {}),
        (f"{HOMER} fell on {WAY} and did not return because of a sore toe.", {}),
        (f"{HOMER} left the game and {WAY} has a sore toe.", {}),
        ("", {}),
        # Somebody else left, whose name we don't know.
        ("Homer had 24 points after the backup center left the game with a sprained wrist.", {}),
        ("Homer scored 30, but an official left the game with a strained calf.", {}),
        ("Homer had 12 points before a teammate left the game with a sore toe.", {}),
        ("Homer watched as the guard exited with a knee injury.", {}),
        # Somebody else with that name.
        ("Coach Rob Homer left the game with an illness.", {}),
        ("Assistant coach Homer left the game with an illness.", {}),
        ("They won although Rob Homer left the game with a sore toe.", {}),
        # Another game, without a day.
        ("Homer, who left the game with a sore calf on opening night, scored 40.", {}),
        ("Homer, who left the opener with a sore calf, scored 40.", {}),
        ("Homer left the game with a sore calf in the preseason.", {}),
        ("Homer, who left the game on Christmas with a sore calf, scored 40.", {}),
        ("A game after Homer left the game with a sore calf, they lost.", {}),
        ("A night after Homer left the game with a sore calf, they lost.", {}),
        ("On opening night, Homer left the game with a sore calf.", {}),
        ("They met again a night after Homer left the game with a sore calf.", {}),
        ("On Nov. 3 in Boston, Homer left the game with a sore calf.", {}),
        # Gone, but not because of an injury.
        ("Homer departed after three quarters with a big lead, resting a sore calf.", {}),
        ("Homer exited to loud cheers in his first start after a knee injury.", {}),
        ("Homer left with 25 points on a night when his team was hurt by turnovers.", {}),
        ("Homer left the game with 12 points and a sore loser's face.", {}),
        # It didn't happen.
        ("Homer could have left the game with a sore back.", {}),
        ("Nobody would have blamed him if Homer left the game with a sore back.", {}),
        ("Neither Way nor Homer left the game with a sore back.", {}),
        # Came back.
        ("Homer briefly left the game with a sore calf.", {}),
        (
            "Homer left the game with a sore calf. It looked bad. After a long time with the"
            " doctors, he returned in the fourth.",
            {},
        ),
        ("Homer left the game with a sore calf.\n\nThe guard was back for the last minutes.", {}),
        ("Homer left the game with a sore calf. He checked back in when Way sat down.", {}),
        ("Homer returned late. Before that, Homer left the game with a sore calf.", {}),
        ("Homer left the game with a sore calf, then hit the winning shot.", {}),
        ("Homer left the game with a sore calf but finished with 40 points.", {}),
        (
            "Homer left the game with a sore calf. Way scored.\n\nHomer was cleared and played the"
            " final four minutes.",
            {},
        ),
        # But this is somebody else.
        ("Homer left the game with a sore calf. Way came back after a rest.", {"1": "calf"}),
        ("Homer left the game with a sore calf. Way scored. He returned to form.", {"1": "calf"}),
        # Clear links.
        ("Homer had 10 points and 10 rebounds before leaving with a sore hip.", {"1": "hip"}),
        ("Homer scored 24 points in 9 minutes before exiting with a sore hip.", {"1": "hip"}),
        ("Homer had to leave the game because of an illness.", {"1": "illness"}),
        ("Homer left early in the third quarter due to a strained left calf.", {"1": "left calf"}),
        ("Homer left the game after he suffered an injury to his right knee.", {"1": "right knee"}),
        ("Homer left the game after spraining his ankle on a drive.", {"1": "ankle"}),
        ("They led when Homer left the game with a sore hip.", {"1": "hip"}),
    ],
)  # fmt: skip
def test_who_left_in_the_report(story, expected):
    names = {id_: name for id_, (_, name) in PLAYERS.items()}
    assert exits_in_report(story, names, set(names) - {"4"}, THURSDAY) == expected


def test_a_full_name_tells_two_players_apart():
    names = {id_: name for id_, (_, name) in PLAYERS.items()}
    story = "Di Twin left the game with a sore toe."
    assert exits_in_report(story, names, set(names), THURSDAY) == {"13": "toe"}


def test_injuries_are_events():
    payload = summary(story=f"{WAY} left the game with a sore toe.")
    assert parse_summary(payload, "g").has_report
    assert events(payload) == [
        {
            "kind": "injury",
            "side": "away",
            "player": {"id": "11", "name": "Al Way"},
            "body_part": "toe",
        }
    ]
    payload["article"]["type"] = "Preview"
    assert not parse_summary(payload, "g").has_report
    assert events(payload) == []


# The injury list


@pytest.mark.parametrize(
    ("comment", "expected"),
    [
        ("Way (toe) won't return to the court this season.", (False, None)),
        ("Way (toe) won't return to the floor for at least six weeks.", (False, None)),
        ("Way (toe) won't return to game action until March.", (False, None)),
        ("Way (personal) left the game to be with his family.", (False, None)),
        ("Way (rest) exited Thursday's win early.", (False, None)),
        ("Way (coach's decision) exited Thursday's win early.", (False, None)),
        ("Way (toe) will start after Road exited Thursday's game.", (False, None)),
        ("Way (toe) left Thursday's practice before the game.", (False, None)),
        ("Way (toe) exited Thursday's game and is questionable to return.", (False, None)),
        ("Way (toe) exited Thursday's 99-90 loss to Boston and did not return.", (True, 3)),
        ("Way (toe) won't return to Thursday's game against Boston.", (True, 3)),
        ("Way (toe) will not return to Thursday&#8217;s contest.", (True, 3)),
        ("Way left Thursday's win with a sore toe.", (True, 3)),
        ("Way (toe) left the game and won't return.", (True, None)),
        ("Way (toe) is out for the remainder of Thursday's game.", (True, 3)),
        ("Way (toe) is out for Thursday's game against Boston.", (False, None)),
        ("Way (left toe) didn't play in Thursday's game.", (False, None)),
        ("Way (toe) left Thursday's practice early.", (False, None)),
        ("Way (toe) returned to Thursday's game.", (False, None)),
        ("Way (toe) exited Thursday's game but returned in the third quarter.", (False, None)),
        ("Way (ejection) exited Thursday's game after he was ejected.", (False, None)),
        ("Way (toe) did not leave Thursday's game.", (False, None)),
        ("Way had surgery on his left toe and is out for the season.", (False, None)),
        ("", (False, None)),
    ],
)
def test_what_the_injury_list_says(comment, expected):
    assert exit_in_comment(comment, "Toe") == expected


@pytest.mark.parametrize(
    ("kind", "comment", "is_injury"),
    [
        ("Toe", "Way exited Thursday's win.", True),
        ("Illness", "Way exited Thursday's win.", True),
        ("Personal", "Way exited Thursday's win.", False),
        ("Personal", "Way (toe) exited Thursday's win.", False),
        ("Not Injury Related", "Way exited Thursday's win.", False),
        ("Rest", "Way exited Thursday's win.", False),
        ("Suspension", "Way exited Thursday's win.", False),
        ("Not Specified", "Way exited Thursday's win.", False),
        ("Not Specified", "Way (toe) exited Thursday's win.", True),
        ("", "Way (illness) exited Thursday's win.", True),
        ("", "Way (undisclosed) exited Thursday's win.", False),
    ],
)
def test_only_an_injury_or_illness(kind, comment, is_injury):
    assert exit_in_comment(comment, kind)[0] == is_injury


def entry(comment, at, player="12", part="Toe", side="Left"):
    return {
        "shortComment": comment,
        "date": at.isoformat(),
        "status": "Out",
        "athlete": {"links": [{"href": f"https://www.example.com/nba/player/_/id/{player}/x"}]},
        "details": {"type": part, "side": side},
    }


def injury_list(*entries):
    return {"injuries": [{"injuries": list(entries)}]}


def test_a_broken_entry_does_not_matter():
    good = entry("Way exited Thursday's loss.", NOW)
    bad = [None, {}, {**good, "athlete": {}}, {**good, "date": None}, {**good, "details": 5}]
    assert len(parse_exits(injury_list(*bad, good))) == 1


# GET /recap


class FakeEspn:
    def __init__(self):
        self.answers = {}
        self.broken = set()
        self.requests = []
        self.list = injury_list(entry("Road is out.", NOW))

    def summary(self, event_id):
        self.requests.append(event_id)
        if event_id in self.broken or "all" in self.broken:
            raise EspnError("down")
        payload = copy.deepcopy(self.answers.get(event_id) or summary())
        payload["header"]["id"] = event_id
        return payload

    def injuries(self):
        return self.list


@pytest.fixture
def espn():
    return FakeEspn()


@pytest.fixture
def add_final(add_game):
    def add(game_id="g", tipoff_at=TIPOFF, home=100, away=80, **changes):
        return add_game(
            id=game_id,
            tipoff_at=tipoff_at,
            status="final",
            home_score=home,
            away_score=away,
            winner="home" if home > away else "away",
            home_team_id=HOME,
            away_team_id=AWAY,
            **changes,
        )

    return add


def recap(client, day=None):
    response = client.get("/api/recap", params={"date": str(day)} if day else {})
    assert response.status_code == 200
    return response.json()


def first_events(client, day=None):
    return [
        (event["kind"], event["player"] and event["player"]["id"], event["body_part"])
        for event in recap(client, day)["games"][0]["details"]["events"]
    ]


def test_recap(client, db, espn, add_final):
    add_final()
    assert recap(client)["games"][0]["details"] is None
    db.add(RosterPlayer(id="2", team_id=HOME, name="Ben Hill Jr."))
    db.commit()
    espn.answers["g"] = summary(
        stats={"2": line(30)}, story=f"{ROAD} left the game with a sore toe."
    )
    import_details(db, espn, "g", "g", NOW)
    (game,) = recap(client)["games"]
    assert game["game"] == client.get("/api/games/g").json()
    details = game["details"]
    assert details["periods"] == [{"home": 25, "away": 20}] * 4
    best = details["home_best"]
    assert (best["points"], best["rebounds"], best["assists"]) == (30, 5, 2)
    assert (best["player"]["name"], best["player"]["has_page"]) == ("Ben Hill Jr.", True)
    assert details["away_best"]["player"]["has_page"] is False
    (event,) = details["events"]
    assert (event["kind"], event["side"], event["body_part"]) == ("injury", "away", "toe")


def test_the_days(client, add_game, add_final):
    today = date(2026, 12, 25)
    assert recap(client)["date"] == str(today)  # nothing has finished yet
    for days in (2, 5):
        add_final(f"g{days}", NOW - timedelta(days=days))
    add_game(id="later")
    add_game(id="off", tipoff_at=NOW - timedelta(days=3), status="postponed")
    found = recap(client)
    assert (found["date"], found["previous_date"], found["next_date"]) == (
        "2026-12-23",
        "2026-12-20",
        None,
    )
    found = recap(client, date(2026, 12, 22))
    assert (found["previous_date"], found["next_date"]) == ("2026-12-20", "2026-12-23")
    assert [game["details"] for game in found["games"]] == [None]
    found = recap(client, date(2026, 12, 21))
    assert (found["games"], found["has_schedule"]) == ([], True)
    assert recap(client, date(2020, 1, 1))["has_schedule"] is False
    assert recap(client, today)["games"][0]["game"]["bot"] is None


def test_bad_dates_and_no_login(client, anonymous):
    for day in ("yesterday", "2026-13-01", "20261224", "1"):
        assert client.get("/api/recap", params={"date": day}).status_code == 422
    assert anonymous.get("/api/recap").status_code == 401


def test_a_corrected_result_hides_the_details(client, db, espn, add_final):
    game = add_final()
    import_details(db, espn, "g", "g", NOW)
    game.home_score = 101
    db.commit()
    assert recap(client)["games"][0]["details"] is None
    with pytest.raises(NoDetails):
        import_details(db, espn, "g", "g", NOW)


def test_no_details_while_a_game_is_not_final(client, db, espn, add_final):
    """ESPN can take a result back for a moment."""
    game = add_final()
    import_details(db, espn, "g", "g", NOW)
    game.status, game.winner = "live", None
    db.commit()
    assert recap(client, THURSDAY)["games"][0]["details"] is None


def test_the_number_of_queries(client, db, espn, add_final, app):
    from sqlalchemy import event

    counts, asked = [], []

    def listener(*args):
        asked.append(args[2])

    for number in range(1, 11):
        add_final(f"g{number}", TIPOFF)
        import_details(db, espn, f"g{number}", f"g{number}", NOW)
        if number in (1, 10):
            asked.clear()
            event.listen(app.state.engine, "before_cursor_execute", listener)
            recap(client)
            event.remove(app.state.engine, "before_cursor_execute", listener)
            counts.append(len(asked))
    assert counts[0] == counts[1]


# Injuries from both sources


def read_list(db, espn, *entries):
    espn.list = injury_list(*entries)
    import_injuries(db, espn, NOW)


def test_the_injury_list_adds_a_player(client, db, espn, add_final):
    add_final()
    read_list(db, espn, entry("Road won't return to Thursday's game.", TIPOFF + HOUR))
    import_details(db, espn, "g", "g", NOW)
    expected = [("injury", "12", "left toe")]
    assert first_events(client) == expected
    # The list has other news now, and the game was read again.
    read_list(db, espn, entry("Road will miss two weeks.", TIPOFF + 20 * HOUR))
    import_details(db, espn, "g", "g", NOW)
    assert first_events(client) == expected


def test_one_injury_from_both(client, db, espn, add_final):
    add_final()
    story = f"{ROAD} left the game with a sore toe. {WAY} left the game with a bruised hip."
    espn.answers["g"] = summary(story=story)
    import_details(db, espn, "g", "g", NOW)
    read_list(
        db,
        espn,
        entry("Road exited Thursday's game.", TIPOFF + HOUR),
        entry("Way exited Thursday's game.", TIPOFF + HOUR, player="11", part="Concussion"),
    )
    assert first_events(client) == [("injury", "12", "left toe"), ("injury", "11", "hip")]


@pytest.mark.parametrize(
    ("comment", "hours", "player", "is_this_game"),
    [
        ("exited Thursday's game", 20, "12", True),
        ("exited Thursday's game", 30, "12", True),
        ("exited Thursday's game", 31, "12", False),
        ("exited Thursday's game", -1, "12", False),
        ("exited Tuesday's game", 20, "12", False),
        ("exited the game", 20, "12", True),
        ("exited the game", 26, "12", False),  # the next evening's
        ("exited Thursday's game", 26, "12", True),
        ("exited Thursday's game", 20, "4", False),  # didn't play
        ("exited Thursday's game", 20, "99", False),
    ],
)
def test_which_game_the_list_is_about(
    client, db, espn, add_final, add_game, comment, hours, player, is_this_game
):
    add_final()
    add_game(id="next", tipoff_at=TIPOFF + 24 * HOUR, home_team_id=AWAY, away_team_id="1")
    import_details(db, espn, "g", "g", NOW)
    read_list(db, espn, entry(f"He {comment}.", TIPOFF + hours * HOUR, player=player))
    assert bool(first_events(client)) == is_this_game


def test_a_report_that_disappears_is_not_forgotten(client, db, espn, add_final):
    add_final()
    periods = ((30, 20), (20, 20), (20, 20), (20, 20), (10, 0))
    espn.answers["g"] = summary(periods, story=f"{ROAD} left the game with a sore toe.")
    espn.answers["g"]["plays"].append(play(1, "5:00", 2, 2, "32", "1", scoring=False))
    import_details(db, espn, "g", "g", NOW)
    expected = first_events(client)
    assert [kind for kind, _, _ in expected] == ["overtime", "injury", "flagrant_foul"]
    del espn.answers["g"]["article"]
    import_details(db, espn, "g", "g", NOW)
    assert first_events(client) == expected
    assert db.get(GameDetails, "g", populate_existing=True).has_report


def test_espns_text_is_not_saved(db, espn, add_final, settings):
    add_final()
    espn.answers["g"] = summary(story=f"{ROAD} left the game in a peculiar way with a sore toe.")
    import_details(db, espn, "g", "g", NOW)
    read_list(db, espn, entry("Road exited Thursday's peculiar game.", TIPOFF + HOUR))
    with closing(connect(settings.database_path)) as connection:
        dump = "".join(connection.iterdump())
    assert "toe" in dump
    assert "peculiar" not in dump


# When games are read


@pytest.fixture
def refresher(app, espn, clock):
    clock.time = TIPOFF
    return DetailsRefresher(app.state.session_factory, espn, clock, 10, 30)


def run(refresher, espn):
    """What was asked before there was nothing left to do now."""
    espn.requests.clear()
    for _ in range(100):
        if refresher.refresh() == 30:
            return list(espn.requests)
    raise AssertionError("The refresh never rests")


def minutes_asked(refresher, espn, clock, until):
    """At which minutes after the tip-off, looking every 5."""
    found = []
    while clock.time < TIPOFF + until:
        found += [round((clock.time - TIPOFF) / MINUTE)] * len(run(refresher, espn))
        clock.time += 5 * MINUTE
    return found


def test_a_game_is_read_when_it_is_over(refresher, espn, clock, add_game, add_final):
    add_game(id="live", tipoff_at=TIPOFF, status="live", home_score=5, away_score=2)
    assert run(refresher, espn) == []
    add_final()
    clock.time = TIPOFF + 150 * MINUTE
    assert run(refresher, espn) == ["g"]
    assert run(refresher, espn) == []


def test_until_the_report_and_once_more(refresher, espn, clock, add_final):
    add_final()
    clock.time = TIPOFF + 150 * MINUTE
    assert minutes_asked(refresher, espn, clock, 200 * MINUTE) == [150, 180]
    espn.answers["g"] = summary(story="A good game.")
    assert minutes_asked(refresher, espn, clock, 60 * HOUR) == [210, 8 * 60]


def test_without_a_report_it_stops_after_a_day(refresher, espn, clock, add_final):
    add_final()
    clock.time = TIPOFF + 150 * MINUTE
    asked = minutes_asked(refresher, espn, clock, 80 * HOUR)
    assert asked[:8] == [150, 180, 210, 240, 270, 300, 330, 360]
    assert asked[8:] == [minute * 60 for minute in range(9, 28, 3)]


def test_a_restart_repeats_nothing(refresher, espn, clock, add_final, app):
    add_final()
    clock.time = TIPOFF + 3 * HOUR
    assert run(refresher, espn) == ["g"]
    again = DetailsRefresher(app.state.session_factory, espn, clock, 10, 30)
    assert run(again, espn) == []


def test_new_games_first_then_from_new_to_old(refresher, espn, clock, add_final):
    clock.time = TIPOFF + 3 * HOUR
    add_final("last")
    run(refresher, espn)
    clock.time += HOUR  # it is due again, for its report
    for days in (10, 40, 3):
        add_final(f"old{days}", TIPOFF - timedelta(days=days))
    add_final("lastseason", TIPOFF - timedelta(days=300), season=2026)
    add_final("fresh", TIPOFF + HOUR)
    assert run(refresher, espn) == ["fresh", "last", "old3", "old10", "old40"]
    assert refresher.refresh() == 30
    clock.time += 2 * HOUR
    assert set(run(refresher, espn)) == {"fresh", "last"}


def test_one_request_every_ten_seconds(refresher, add_final):
    for days in range(3):
        add_final(f"g{days}", TIPOFF - timedelta(days=days + 5))
    assert [refresher.refresh() for _ in range(4)] == [10, 10, 10, 30]


def test_broken_games_do_not_hold_up_others(refresher, espn, clock, add_final):
    """One without an answer, and three that can't be read."""
    clock.time = TIPOFF + 3 * HOUR
    for number in range(8):
        add_final(f"g{number}", TIPOFF - number * MINUTE)
    espn.broken = {"g0"}
    for number in (1, 2, 3):
        espn.answers[f"g{number}"] = summary(((1, 0),) * 4)
    assert run(refresher, espn) == [f"g{number}" for number in range(8)]
    asked = []
    for _ in range(24 * 60):
        clock.time += MINUTE
        asked += [name for name in run(refresher, espn) if name in ("g0", "g1")]
    assert 8 <= asked.count("g0") <= 12  # after 1, 2, 4 ... minutes
    assert 8 <= asked.count("g1") <= 12


def test_when_espn_is_down(refresher, espn, clock, add_final, db):
    clock.time = TIPOFF + 3 * HOUR
    for number in range(50):
        add_final(f"g{number}", TIPOFF - number * HOUR)
    espn.broken = {"all"}
    assert len(run(refresher, espn)) == 2
    asked = 0
    for _ in range(6 * 60):
        clock.time += MINUTE
        asked += len(run(refresher, espn))
    assert 6 <= asked <= 16  # over six hours
    espn.broken = set()
    clock.time += HOUR
    assert len(run(refresher, espn)) >= 45
    clock.time += HOUR
    run(refresher, espn)
    assert db.scalar(select(func.count(GameDetails.game_id))) == 50


def test_a_corrected_result_is_read_again(refresher, espn, clock, add_final, db, client):
    game = add_final()
    clock.time = TIPOFF + 60 * HOUR
    assert run(refresher, espn) == ["g"]
    game.home_score = 101
    db.commit()
    assert run(refresher, espn) == ["g"]  # ESPN hasn't changed it here yet
    espn.answers["g"] = summary(((26, 20), (25, 20), (25, 20), (25, 20)))
    clock.time += MINUTE
    assert run(refresher, espn) == ["g"]
    assert recap(client)["games"][0]["details"]["periods"][0]["home"] == 26


def test_a_makeup_game_is_asked_by_its_new_id(refresher, espn, clock, add_final):
    add_final(espn_id="makeup")
    clock.time = TIPOFF + 3 * HOUR
    assert run(refresher, espn) == ["makeup"]


def test_the_request():
    def handle(request):
        assert request.url.path.endswith("/basketball/nba/summary")
        assert dict(request.url.params) == {"event": "77"}
        return httpx.Response(200, json={"header": {}})

    assert EspnClient(httpx.MockTransport(handle)).summary("77") == {"header": {}}


# The sample, and older databases


def test_the_sample_shows_it_offline(client, db, clock):
    load_sample(db, clock)
    found = recap(client)
    kinds = set()
    games = 0
    while True:
        for game in found["games"]:
            if game["game"]["status"] == "final":
                games += 1
                kinds |= {event["kind"] for event in game["details"]["events"]}
        if found["previous_date"] is None:
            break
        found = recap(client, found["previous_date"])
    assert games == db.scalar(select(func.count(Game.id)).where(Game.status == "final")) == 28
    assert {"injury", "ejection", "overtime", "comeback", "flagrant_foul"} <= kinds
    load_sample(db, clock)


def test_a_database_from_before_the_recap(client, settings, clock, app, db, espn, add_final):
    add_final()
    app.state.engine.dispose()
    with closing(connect(settings.database_path)) as connection:
        for table in ("game_details", "exit_reports"):
            connection.execute(f"DROP TABLE {table}")
    assert check(settings.database_path).accounts == 1  # such a backup can be restored
    with ContractClient(create_app(settings, clock), cookies=dict(client.cookies)) as later:
        assert recap(later)["games"][0]["details"] is None
        import_details(db, espn, "g", "g", NOW)
        read_list(db, espn, entry("Road exited Thursday's game.", TIPOFF + HOUR))
        assert first_events(later) == [("injury", "12", "left toe")]
    assert check(settings.database_path).accounts == 1
    assert db.scalar(select(func.count()).select_from(ExitReport)) == 1
