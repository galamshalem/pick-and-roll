"""My stats: which picks count, the bot on the same games, streaks and the best team."""

import pytest

from app import images
from tests.test_games import pick

NOTHING = {"correct": 0, "wrong": 0, "points": 0, "accuracy": None}
KNICKS, SPURS, CELTICS, HAWKS = "18", "24", "2", "1"


def stats(client):
    response = client.get("/api/me/stats")
    assert response.status_code == 200
    return response.json()


def streaks(client):
    mine = stats(client)
    return mine["current_streak"], mine["best_streak"]


def record(correct, wrong, points):
    accuracy = correct / (correct + wrong) if correct + wrong else None
    return {"correct": correct, "wrong": wrong, "points": points, "accuracy": accuracy}


@pytest.fixture
def play(client, add_game, finish):
    """Pick one side in several games, an hour apart, and end them. W is a correct pick."""
    hours = iter(range(1, 1000))

    def run(results, side="home", player=client, **fields):
        other = "away" if side == "home" else "home"
        games = [add_game(hours=next(hours), **fields) for _ in results]
        for game in games:
            assert pick(player, game, side).status_code == 201
        for game, result in zip(games, results, strict=True):
            finish(game, side if result == "W" else other)
        return games

    return run


@pytest.fixture
def set_status(db):
    def change(game, status):
        game.status, game.winner = status, None
        db.commit()

    return change


def test_no_picks(client, add_game, finish):
    finish(add_game(forecast=0.7), "home")  # not picked
    assert stats(client) == {
        "me": NOTHING,
        "same_games": {"me": NOTHING, "bot": NOTHING},
        "current_streak": 0,
        "best_streak": 0,
        "best_team": None,
    }


def test_all_together(client, play):
    play("WWWL", forecast=0.7)
    assert stats(client) == {
        "me": record(3, 1, 32),
        "same_games": {"me": record(3, 1, 32), "bot": record(3, 1, 32)},
        "current_streak": 0,
        "best_streak": 3,
        "best_team": {
            "id": KNICKS,
            "abbreviation": "NY",
            "name": "New York Knicks",
            "logo_url": images.logo_url("NY"),
            "correct": 3,
            "wrong": 1,
        },
    }


@pytest.mark.parametrize("status", ["cancelled", "postponed", "scheduled", "live"])
def test_waiting_and_void_games_change_nothing(client, play, set_status, status):
    games = play("WWLW", forecast=0.7)
    set_status(games[2], status)
    mine = stats(client)
    assert mine["me"] == record(3, 0, 32)
    assert mine["same_games"] == {"me": record(3, 0, 32), "bot": record(3, 0, 32)}
    assert (mine["current_streak"], mine["best_streak"]) == (3, 3)
    assert (mine["best_team"]["correct"], mine["best_team"]["wrong"]) == (3, 0)


def test_only_waiting_games(client, add_game):
    pick(client, add_game(forecast=0.7))
    mine = stats(client)
    assert mine["me"] == NOTHING
    assert mine["same_games"] == {"me": NOTHING, "bot": NOTHING}
    assert (mine["current_streak"], mine["best_team"]) == (0, None)


def test_points_equal_my_picks(client, play):
    play("WWWWLW", forecast=0.3)
    play("LWWWL", side="away", forecast=0.45)
    play("WW")
    points = stats(client)["me"]["points"]
    assert points == client.get("/api/me/picks").json()["points"] > 0


# Against the bot


def test_games_without_a_forecast_are_left_out_for_both(client, play):
    play("WW")
    play("WL", forecast=0.7)
    mine = stats(client)
    assert mine["me"] == record(3, 1, 32)
    # My third correct pick in a row keeps its Heat Check. The bot's streak has only these games.
    assert mine["same_games"] == {"me": record(1, 1, 12), "bot": record(1, 1, 10)}


def test_the_bot_can_disagree(client, play):
    play("WL", forecast=0.2)  # it picks the away team
    play("W", forecast=0.5)  # even means the home team
    mine = stats(client)["same_games"]
    assert mine == {"me": record(2, 1, 25), "bot": record(2, 1, 20)}


def test_the_bots_streak_skips_games_i_did_not_pick(client, play, add_game, finish):
    play("WW", forecast=0.7)
    finish(add_game(hours=2.5, forecast=0.7), "away")  # it was wrong, but I didn't pick
    play("W", forecast=0.7)
    assert stats(client)["same_games"]["bot"] == record(3, 0, 32)


def test_both_have_the_same_number_of_games(client, play):
    play("WLW", forecast=0.8)
    play("LL", side="away", forecast=0.4)
    play("WLL")
    same = stats(client)["same_games"]
    assert {row["correct"] + row["wrong"] for row in same.values()} == {5}


# Streaks


@pytest.mark.parametrize(
    ("results", "expected"),
    [("W", (1, 1)), ("L", (0, 0)), ("WWL", (0, 2)), ("WWWLW", (1, 3)), ("WLWW", (2, 2))],
)
def test_streaks(client, play, results, expected):
    play(results)
    assert streaks(client) == expected


def test_streaks_follow_tipoff_then_id(client, add_game, finish):
    results = {("late", 3): "home", ("b", 2): "home", ("a", 2): "away", ("early", 1): "home"}
    for (game_id, hours), winner in results.items():  # picked in another order
        game = add_game(id=game_id, hours=hours)
        pick(client, game)
        finish(game, winner)
    assert streaks(client) == (2, 2)  # early, then a is wrong, b, late


def test_a_skipped_game_does_not_end_a_streak(client, play, add_game, finish):
    play("WW")
    finish(add_game(hours=2.5), "away")
    play("W")
    assert streaks(client) == (3, 3)


def test_corrected_result(client, play, finish):
    games = play("WWW")
    finish(games[1], "away")
    assert streaks(client) == (1, 1)


# Best team


def best(client):
    team = stats(client)["best_team"]
    return team and (team["abbreviation"], team["correct"], team["wrong"])


def test_two_picks_are_not_enough(client, play):
    play("WW")
    assert best(client) is None
    play("L")
    assert best(client) == ("NY", 2, 1)


def test_picking_against_a_team_does_not_count(client, play):
    play("WW")
    play("W", side="away")  # New York at home, but San Antonio picked
    assert best(client) is None


def test_always_wrong_is_no_best_team(client, play):
    play("LLL")
    assert best(client) is None


def test_home_and_away_games_count_together(client, play):
    play("WL", home_team_id=CELTICS)
    play("W", side="away", home_team_id=HAWKS, away_team_id=CELTICS)
    assert best(client) == ("BOS", 2, 1)


def test_highest_percentage_wins(client, play):
    play("WWWWL", home_team_id=KNICKS)
    play("WWW", home_team_id=CELTICS)
    assert best(client) == ("BOS", 3, 0)


def test_equal_percentage_more_correct_wins(client, play):
    play("WWL", home_team_id=CELTICS)
    play("WWLWWL", home_team_id=KNICKS)
    assert best(client) == ("NY", 4, 2)


@pytest.mark.parametrize("order", [(KNICKS, CELTICS), (CELTICS, KNICKS)])
def test_completely_equal_goes_by_name(client, play, order):
    for team_id in order:
        play("WWW", home_team_id=team_id)
    assert best(client) == ("BOS", 3, 0)


# Other users


def test_other_users_never_matter(client, make_client, play):
    omer = make_client("omer")
    games = play("WWL", forecast=0.7)
    before = stats(client)
    empty = stats(omer)
    assert empty["me"] == NOTHING
    play("LLLWWWWW", player=omer, forecast=0.7)
    assert stats(client) == before
    assert stats(omer)["me"] == record(5, 3, 56)
    assert len(games) == 3
