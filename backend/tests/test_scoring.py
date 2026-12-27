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


# Where the points came from


def statement(client):
    """{game id: (result, points, streak, total after it)} from /me/picks."""
    result = {}
    for game in client.get("/api/me/picks", params={"limit": 100}).json()["games"]:
        mine = game["pick"]
        total_here = mine["points"] and mine["points"]["total"]
        result[game["id"]] = (mine["result"], total_here, mine["streak"], mine["points_after"])
    return result


def sources(client, **params):
    """(count, points) of the correct picks, upsets and Heat Checks."""
    found = client.get("/api/me/picks", params=params).json()["sources"]
    return [tuple(found[kind].values()) for kind in ("correct_picks", "upsets", "heat_checks")]


@pytest.fixture
def season(client, add_game, finish, db):
    """Ten picks of the home team, in the order of tip-off. "e" and "f" start together."""
    plan = [
        # id, hours, chance of the home team, how it ends
        ("a", 1, 0.7, "home"),
        ("b", 2, 0.3, "home"),
        ("c", 3, 0.7, "cancelled"),
        ("d", 4, 0.7, "home"),
        ("f", 5, 0.7, "away"),
        ("e", 5, 0.2, "home"),
        ("g", 6, None, "live"),
        ("h", 7, None, "home"),
        ("i", 8, 0.7, "postponed"),
        ("j", 9, 0.1, "away"),
    ]
    games = {
        game_id: add_game(id=game_id, hours=hours, forecast=chance)
        for game_id, hours, chance, _ in plan
    }
    for game in games.values():
        pick(client, game)
    for game_id, _, _, end in plan:
        if end in ("home", "away"):
            finish(games[game_id], end)
        else:
            games[game_id].status = end
    db.commit()
    return games


def test_every_pick_shows_its_streak_and_total(client, season):
    assert statement(client) == {
        "a": ("correct", 10, 1, 10),
        "b": ("correct", 15, 2, 25),  # an upset
        "c": ("void", 0, 2, 25),
        "d": ("correct", 12, 3, 37),  # the third in a row
        "e": ("correct", 17, 4, 54),  # an upset and a Heat Check, before "f" by its id
        "f": ("wrong", 0, 0, 54),
        "g": ("pending", None, None, None),
        "h": ("correct", 10, 1, 64),
        "i": ("pending", None, None, None),
        "j": ("wrong", 0, 0, 64),
    }
    assert sources(client) == [(5, 50), (2, 10), (2, 4)]
    assert total(client) == 64


def test_a_corrected_result_changes_what_comes_after(client, season, finish):
    finish(season["b"], "away")
    after = statement(client)
    assert after["a"] == ("correct", 10, 1, 10)
    assert after["b"] == ("wrong", 0, 0, 10)
    assert after["c"] == ("void", 0, 0, 10)
    assert after["d"] == ("correct", 10, 1, 20)
    assert after["e"] == ("correct", 15, 2, 35)
    assert after["h"] == ("correct", 10, 1, 45)
    assert sources(client) == [(4, 40), (1, 5), (0, 0)]
    finish(season["b"], "home")
    assert statement(client)["h"] == ("correct", 10, 1, 64)


def test_a_late_result_goes_into_its_place(client, season, finish):
    finish(season["g"], "home")
    after = statement(client)
    assert after["f"] == ("wrong", 0, 0, 54)
    assert after["g"] == ("correct", 10, 1, 64)
    assert after["h"] == ("correct", 10, 2, 74)


def test_void_and_wrong_before_any_points(client, play, db):
    games = play([None, "away"])
    games[0].status = "cancelled"
    db.commit()
    assert [statement(client)[g.id] for g in games] == [("void", 0, 0, 0), ("wrong", 0, 0, 0)]


def test_sources_add_up(client, season):
    page = client.get("/api/me/picks").json()
    assert sum(source["points"] for source in page["sources"].values()) == page["points"]
    totals = [game["pick"]["points_after"] for game in page["games"]]  # newest first
    assert next(after for after in totals if after is not None) == page["points"]


def test_pages_do_not_change_the_sums(client, season):
    whole = client.get("/api/me/picks").json()
    paged = []
    for offset in range(0, 12, 3):
        page = client.get("/api/me/picks", params={"limit": 3, "offset": offset}).json()
        assert (page["sources"], page["points"]) == (whole["sources"], whole["points"])
        paged += page["games"]
    assert paged == whole["games"]


def test_only_picks_that_earned_points(client, season):
    whole = client.get("/api/me/picks").json()
    assert client.get("/api/me/picks", params={"earned": "false"}).json() == whole
    page = client.get("/api/me/picks", params={"earned": "true"}).json()
    assert [game["id"] for game in page["games"]] == ["h", "e", "d", "b", "a"]
    assert page["total"] == 5
    assert (page["points"], page["sources"]) == (whole["points"], whole["sources"])
    # The streaks and totals still count the picks that are left out.
    assert page["games"] == [game for game in whole["games"] if game["id"] in "abdeh"]


def test_pages_of_picks_that_earned_points(client, season):
    def page(offset):
        params = {"earned": "true", "limit": 2, "offset": offset}
        found = client.get("/api/me/picks", params=params).json()
        assert (found["total"], found["points"]) == (5, 64)
        return [game["id"] for game in found["games"]]

    assert [page(offset) for offset in (0, 2, 4, 5, 6)] == [["h", "e"], ["d", "b"], ["a"], [], []]


def test_nothing_earned(client, make_client, season, add_game, finish):
    omer = make_client("omer")
    lost, waiting = add_game(hours=20), add_game(hours=21)
    pick(omer, lost)
    pick(omer, waiting)
    finish(lost, "away")
    page = omer.get("/api/me/picks", params={"earned": "true"}).json()
    assert (page["total"], page["points"], page["games"]) == (0, 0, [])
    assert omer.get("/api/me/picks").json()["total"] == 2


@pytest.mark.parametrize("value", ["", "maybe", "2"])
def test_bad_earned(client, value):
    assert client.get("/api/me/picks", params={"earned": value}).status_code == 422


def test_the_same_pick_everywhere(client, season):
    mine = {game["id"]: game["pick"] for game in client.get("/api/me/picks").json()["games"]}
    days = {str(game.date) for game in season.values()}
    listed = [
        game
        for day in days
        for game in client.get("/api/games", params={"date": day}).json()["games"]
    ]
    assert {game["id"]: game["pick"] for game in listed} == mine
    for game_id, expected in mine.items():
        assert client.get(f"/api/games/{game_id}").json()["pick"] == expected


def test_other_users_do_not_change_my_sums(client, make_client, season, add_game, finish):
    before = statement(client), sources(client)
    omer = make_client("omer")
    game = add_game(hours=2.5)
    pick(omer, game)
    finish(game, "home")
    assert (statement(client), sources(client)) == before
    assert statement(omer) == {game.id: ("correct", 10, 1, 10)}
    assert sources(omer) == [(1, 10), (0, 0), (0, 0)]
