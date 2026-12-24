import pytest

from tests.test_games import pick


def points(client):
    """{game id: (result, base, upset, heat check, total)} from /me/picks."""
    result = {}
    for game in client.get("/api/me/picks", params={"limit": 100}).json()["games"]:
        mine = game["pick"]
        result[game["id"]] = (mine["result"], *(mine["points"] or {}).values())
    return result


PENDING = ("pending",)
VOID = ("void", 0, 0, 0, 0)
WRONG = ("wrong", 0, 0, 0, 0)
CORRECT = ("correct", 10, 0, 0, 10)
HEAT = ("correct", 10, 0, 2, 12)


@pytest.fixture
def play(client, add_game, finish):
    """Pick the home team in several games, then end them with these winners."""

    def run(winners, **fields):
        games = [add_game(hours=hour, **fields) for hour in range(1, len(winners) + 1)]
        for game in games:
            pick(client, game, "home")
        for game, winner in zip(games, winners, strict=True):
            if winner:
                finish(game, winner)
        return games

    return run


def test_heat_check(client, play):
    games = play(["home", "home", "home", "home", "away", "home"])
    expected = [CORRECT, CORRECT, HEAT, HEAT, WRONG, CORRECT]
    assert [points(client)[game.id] for game in games] == expected


def test_scoring_twice_gives_the_same_answer(client, play):
    play(["home"] * 4)
    assert points(client) == points(client)


def test_corrected_result_changes_later_streaks(client, play, finish):
    games = play(["home"] * 4)
    finish(games[1], "away")
    assert [points(client)[g.id] for g in games] == [CORRECT, WRONG, CORRECT, CORRECT]
    finish(games[1], "home")
    assert [points(client)[g.id] for g in games] == [CORRECT, CORRECT, HEAT, HEAT]


def test_skipped_and_cancelled_games_keep_the_streak(client, play, add_game, finish, db):
    games = play(["home", "home", None, "home"])
    games[2].status = "cancelled"
    db.commit()
    finish(add_game(hours=2.5), "away")  # not picked
    assert [points(client)[g.id] for g in games] == [CORRECT, CORRECT, VOID, HEAT]


def test_streak_follows_tipoff_not_the_order_of_picking(client, add_game, finish):
    late, early, middle = add_game(hours=3), add_game(hours=1), add_game(hours=2)
    for game in (late, early, middle):
        pick(client, game)
        finish(game, "home")
    assert points(client) == {early.id: CORRECT, middle.id: CORRECT, late.id: HEAT}


def test_same_tipoff_follows_id(client, add_game, finish):
    for game_id in ("3", "1", "2"):
        game = add_game(id=game_id)
        pick(client, game)
        finish(game, "home")
    assert points(client) == {"1": CORRECT, "2": CORRECT, "3": HEAT}


def test_postponed_game_is_scored_when_played(client, play, db, finish):
    (game,) = play([None])
    game.status = "postponed"
    db.commit()
    assert points(client)[game.id] == PENDING
    finish(game, "home")
    assert points(client)[game.id] == CORRECT


@pytest.mark.parametrize("status", ["scheduled", "live"])
def test_unfinished_games_are_pending(client, play, db, status):
    (game,) = play([None])
    game.status, game.home_score, game.away_score = status, 90, 2
    db.commit()
    assert points(client)[game.id] == PENDING


@pytest.mark.parametrize(
    ("home_chance", "side", "bonus"),
    [
        (0.39, "home", 5),
        (0.40, "home", 0),
        (0.41, "home", 0),
        (0.61, "away", 5),
        (0.60, "away", 0),
        (0.59, "away", 0),
        (None, "away", 0),
    ],
)
def test_upset_bonus(client, add_game, finish, home_chance, side, bonus):
    game = add_game(forecast=home_chance)
    pick(client, game, side)
    finish(game, side)
    assert points(client)[game.id] == ("correct", 10, bonus, 0, 10 + bonus)


def test_no_upset_bonus_for_a_wrong_pick(client, add_game, finish):
    game = add_game(forecast=0.2)
    pick(client, game, "home")
    finish(game, "away")
    assert points(client)[game.id] == WRONG


def test_every_bonus_together(client, play):
    games = play(["home"] * 3, forecast=0.1)
    assert points(client)[games[2].id] == ("correct", 10, 5, 2, 17)


def test_one_game_shows_the_same_points_as_the_list(client, play):
    game = play(["home"] * 3)[2]
    single = client.get(f"/api/games/{game.id}").json()
    assert single["pick"]["points"] == {"base": 10, "upset": 0, "heat_check": 2, "total": 12}


def test_users_have_separate_streaks(client, make_client, play, add_game, finish):
    play(["home", "home"])
    omer = make_client("omer")
    game = add_game(hours=5)
    pick(client, game)
    pick(omer, game)
    finish(game, "home")
    assert points(client)[game.id] == HEAT
    assert points(omer)[game.id] == CORRECT


def total(client, **params):
    return client.get("/api/me/picks", params=params).json()["points"]


def test_total_is_the_same_on_every_page(client, play):
    play(["home"] * 3, forecast=0.3)  # 10 + 5, 10 + 5, 10 + 5 + 2
    assert total(client) == 47
    assert [total(client, limit=1, offset=offset) for offset in range(4)] == [47] * 4


def test_pending_and_cancelled_games_add_nothing_to_the_total(client, play, db):
    games = play([None, None])
    assert total(client) == 0
    games[0].status = "cancelled"
    db.commit()
    assert total(client) == 0
    play(["home", "away"])
    assert total(client) == 10


def test_total_leaves_out_other_users(client, make_client, add_game, finish):
    other = make_client("omer")
    game, theirs = add_game(), add_game(hours=3)
    pick(client, game, "away")
    pick(other, game, "home")
    pick(other, theirs, "home")
    finish(game, "home")
    finish(theirs, "home")
    assert (total(client), total(other)) == (0, 20)


def test_corrected_result_changes_the_total(client, play, finish):
    games = play(["home"] * 4)
    assert total(client) == 44  # 10 + 10 + 12 + 12
    finish(games[1], "away")
    assert total(client) == 30
    finish(games[1], "home")
    assert total(client) == 44
