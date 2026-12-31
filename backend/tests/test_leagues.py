"""Friend leagues: codes, limits, the table, and what friends may see."""

import json
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta

import pytest
from sqlalchemy import event, func, select

from app import leagues
from app.models import League, LeagueMember, Pick, User
from tests.conftest import NOW, NOW_TEXT
from tests.test_games import pick

BOT = "Sixth Man"


def create(client, name="Friends"):
    response = client.post("/api/leagues", json={"name": name})
    assert response.status_code == 201
    return response.json()


def join(client, code):
    return client.post("/api/leagues/join", json={"invite_code": code})


def table(client, league):
    response = client.get(f"/api/leagues/{league['id']}/standings")
    assert response.status_code == 200
    return response.json()["rows"]


def records(client, league):
    """{username: (rank, correct, wrong, points)}"""
    return {
        row["username"]: (
            row["rank"],
            row["record"]["correct"],
            row["record"]["wrong"],
            row["record"]["points"],
        )
        for row in table(client, league)
    }


def friends_picks(client, league, game_id):
    return client.get(f"/api/leagues/{league['id']}/games/{game_id}/picks")


@pytest.fixture
def add_users(db):
    """People without a login, straight into the database. That is much faster."""

    def add(*usernames, league=None):
        users = [User(username=name, password_hash="-", created_at=NOW) for name in usernames]
        db.add_all(users)
        db.flush()
        if league:
            db.add_all(
                LeagueMember(league_id=league["id"], user_id=user.id, joined_at=NOW)
                for user in users
            )
        db.commit()
        return users

    return add


@pytest.fixture
def give_picks(db):
    def give(user, games, side="home"):
        db.add_all(Pick(user_id=user.id, game_id=g.id, side=side, locked_at=NOW) for g in games)
        db.commit()

    return give


# Create, list and join


def test_create(client):
    league = create(client, "  Sunday crew ")
    code = league.pop("invite_code")
    assert len(code) == 8
    assert set(code) <= set(leagues.CODE_ALPHABET)
    assert league == {
        "id": 1,
        "name": "Sunday crew",
        "member_count": 1,
        "is_manager": True,
        "created_at": NOW_TEXT,
        "picture_url": None,
    }


@pytest.mark.parametrize("name", ["x", "x" * 50, " " * 30 + "x" * 50 + "\n", "חברים 🏀"])
def test_good_names(client, name):
    assert create(client, name)["name"] == name.strip()


@pytest.mark.parametrize(
    "body", [{}, *({"name": n} for n in ("", "   ", "\t\n", "x" * 51, None, 7))]
)
def test_bad_names(client, body):
    assert client.post("/api/leagues", json=body).status_code == 422
    assert client.get("/api/leagues").json() == []


def test_a_broken_character_is_refused(client):
    headers = {"Content-Type": "application/json"}
    for path, field in (("", "name"), ("/join", "invite_code")):
        content = json.dumps({field: "\ud800"})
        response = client.post(f"/api/leagues{path}", content=content, headers=headers)
        assert response.status_code == 422


def test_my_leagues_newest_first(client, make_client, clock):
    first = create(client, "First")
    omer = make_client("omer")
    create(omer, "Not mine")
    second = create(client, "Second")  # at the same moment
    clock.time += timedelta(days=1)
    third = create(omer, "Third")
    join(client, third["invite_code"])
    assert [
        (league["name"], league["member_count"]) for league in client.get("/api/leagues").json()
    ] == [
        ("Third", 2),
        ("Second", 1),
        ("First", 1),
    ]
    assert client.get("/api/leagues").json()[1:] == [second, first]


def test_a_taken_code_is_not_used_again(client, monkeypatch):
    codes = iter(["AAAA2222", "AAAA2222", "AAAA2222", "BBBB3333"])
    monkeypatch.setattr(leagues, "_new_code", lambda: next(codes))
    assert [create(client)["invite_code"] for _ in range(2)] == ["AAAA2222", "BBBB3333"]


def test_join(client, make_client):
    league = create(client)
    omer = make_client("omer")
    response = join(omer, league["invite_code"])
    joined = {**league, "member_count": 2, "is_manager": False}
    assert (response.status_code, response.json()) == (200, joined)
    assert omer.get("/api/leagues").json() == [joined]
    assert client.get("/api/leagues").json() == [{**league, "member_count": 2}]


@pytest.mark.parametrize("typed", ["abcd2345", "ABCD-2345", " ab cd\t23-45 ", "a-b-c-d-2-3-4-5"])
def test_how_a_code_is_typed_does_not_matter(client, make_client, monkeypatch, typed):
    monkeypatch.setattr(leagues, "_new_code", lambda: "ABCD2345")
    create(client)
    assert join(make_client("omer"), typed).status_code == 200


@pytest.mark.parametrize("code", ["ABCD2346", "ABCD234", " ", "-", "%", "ABCD_345", "0"])
def test_unknown_code(client, make_client, monkeypatch, code):
    monkeypatch.setattr(leagues, "_new_code", lambda: "ABCD2345")
    create(client)
    response = join(make_client("omer"), code)
    assert (response.status_code, response.json()["code"]) == (404, "not_found")


@pytest.mark.parametrize("code", ["", "A" * 21, None, 12345678])
def test_bad_code(client, code):
    assert join(client, code).status_code == 422


# Limits


def test_full_league(client, make_client, add_users):
    league = create(client)
    add_users(*(f"user{n}" for n in range(18)), league=league)
    omer, noa = make_client("omer"), make_client("noa")
    assert join(omer, league["invite_code"]).json()["member_count"] == 20
    response = join(noa, league["invite_code"])
    assert (response.status_code, response.json()["code"]) == (409, "league_full")
    assert noa.get("/api/leagues").json() == []
    # Whoever is in already gets the league.
    again = join(omer, league["invite_code"])
    assert (again.status_code, again.json()["member_count"]) == (200, 20)


def test_a_league_with_more_people_only_refuses_new_ones(client, make_client, add_users):
    """From before the limit was lowered."""
    league = create(client)
    omer, noa = make_client("omer"), make_client("noa")
    join(omer, league["invite_code"])
    add_users(*(f"user{n}" for n in range(23)), league=league)
    assert len(table(client, league)) == 26  # 25 people and the bot
    assert client.get("/api/leagues").json()[0]["member_count"] == 25
    again = join(omer, league["invite_code"])
    assert (again.status_code, again.json()["member_count"]) == (200, 25)
    renamed = client.patch(f"/api/leagues/{league['id']}", json={"name": "Big"})
    assert (renamed.status_code, renamed.json()["member_count"]) == (200, 25)
    assert join(noa, league["invite_code"]).json()["code"] == "league_full"
    # One place less is still too many, also for the person who left.
    assert omer.post(f"/api/leagues/{league['id']}/leave").status_code == 204
    for person in (omer, noa):
        assert join(person, league["invite_code"]).json()["code"] == "league_full"
    assert len(table(client, league)) == 25


def test_too_many_leagues(client, make_client):
    omer = make_client("omer")
    extra = create(omer)
    mine = [create(client) for _ in range(20)]
    for response in (
        client.post("/api/leagues", json={"name": "One more"}),
        join(client, extra["invite_code"]),
    ):
        assert (response.status_code, response.json()["code"]) == (409, "too_many_leagues")
    assert len(client.get("/api/leagues").json()) == 20
    assert join(client, mine[0]["invite_code"]).status_code == 200
    # Nothing was left behind.
    assert omer.get("/api/leagues").json() == [extra]


def test_a_refused_league_is_not_saved(client, db, monkeypatch):
    monkeypatch.setattr(leagues, "MOST_LEAGUES", 0)
    assert client.post("/api/leagues", json={"name": "x"}).status_code == 409
    assert db.scalar(select(func.count(League.id))) == 0


def together(calls):
    with ThreadPoolExecutor(len(calls)) as pool:
        return sorted(future.result().status_code for future in [pool.submit(c) for c in calls])


def test_the_last_place_goes_to_one(client, make_client, add_users, db):
    league = create(client)
    add_users(*(f"user{n}" for n in range(18)), league=league)
    people = [make_client(f"late{n}") for n in range(6)]
    calls = [lambda person=person: join(person, league["invite_code"]) for person in people]
    assert together(calls) == [200] + [409] * 5
    assert db.scalar(select(func.count()).select_from(LeagueMember)) == 20


def test_twenty_leagues_also_when_requests_arrive_together(client, make_client):
    other = make_client("omer")
    codes = [create(other)["invite_code"] for _ in range(3)]
    for _ in range(19):
        create(client)
    calls = [lambda code=code: join(client, code) for code in codes]
    calls += [lambda: client.post("/api/leagues", json={"name": "x"})] * 3
    statuses = together(calls)
    assert statuses[0] in (200, 201)
    assert statuses[1:] == [409] * 5
    assert len(client.get("/api/leagues").json()) == 20


def test_joining_twice_together(client, make_client, db):
    league = create(client)
    omer = make_client("omer")
    assert together([lambda: join(omer, league["invite_code"])] * 6) == [200] * 6
    assert db.scalar(select(func.count()).select_from(LeagueMember)) == 2


# The table


def test_new_league(client):
    league = create(client)
    nothing = {"correct": 0, "wrong": 0, "points": 0, "accuracy": None}
    response = client.get(f"/api/leagues/{league['id']}/standings").json()
    assert response == {
        "league": league,
        "rows": [
            {"rank": 1, "username": "dana", "is_bot": False, "is_me": True, "record": nothing},
            {"rank": 1, "username": BOT, "is_bot": True, "is_me": False, "record": nothing},
        ],
    }


def test_points_and_accuracy(client, make_client, add_game, finish):
    league = create(client)
    omer = make_client("omer")
    join(omer, league["invite_code"])
    games = [add_game(hours=n, forecast=0.7) for n in (1, 2, 3)]
    for game in games:
        pick(client, game)
    pick(omer, games[0], "away")
    for game, winner in zip(games, ("home", "home", "away"), strict=True):
        finish(game, winner)
    dana, bot, last = table(client, league)
    assert (dana["username"], bot["username"], last["username"]) == ("dana", BOT, "omer")
    assert dana["record"] == bot["record"]
    assert dana["record"] == {
        "correct": 2,
        "wrong": 1,
        "points": 20,
        "accuracy": pytest.approx(2 / 3),
    }
    assert last["record"] == {"correct": 0, "wrong": 1, "points": 0, "accuracy": 0}
    assert [row["is_me"] for row in table(omer, league)] == [False, False, True]


def test_everybody_starts_at_zero(client, make_client, add_game, finish, clock):
    omer = make_client("omer")
    for number in range(1, 5):
        game = add_game(hours=number, forecast=0.6)
        pick(client, game)
        pick(omer, game)
        finish(game, "home")
    clock.time = NOW + timedelta(days=2)
    league = create(client)
    join(omer, league["invite_code"])
    nothing = {"correct": 0, "wrong": 0, "points": 0, "accuracy": None}
    assert [(row["username"], row["rank"], row["record"]) for row in table(client, league)] == [
        ("dana", 1, nothing),
        ("omer", 1, nothing),
        (BOT, 1, nothing),
    ]
    assert client.get("/api/me/picks").json()["points"] == 44  # they stay in My picks


def test_only_games_from_the_creation_on_count(client, add_game, finish, clock):
    """The tip-off decides, not when the pick was made or when the game ended."""
    running, same, later = (add_game(hours=n, forecast=0.6) for n in (2, 3, 4))
    for game in (running, same, later):
        pick(client, game)
    clock.time = same.tipoff_at
    league = create(client)
    finish(running, "home")
    assert records(client, league) == {"dana": (1, 0, 0, 0), BOT: (1, 0, 0, 0)}
    finish(same, "home")
    assert records(client, league) == {"dana": (1, 1, 0, 10), BOT: (1, 1, 0, 10)}
    finish(later, "home")  # with a Heat Check
    assert records(client, league) == {"dana": (1, 2, 0, 22), BOT: (1, 2, 0, 22)}


def test_a_streak_from_before_the_league_counts(client, add_game, finish, clock):
    games = [add_game(hours=n, forecast=0.6) for n in range(1, 5)]
    for game in games:
        pick(client, game)
        finish(game, "home")
    clock.time = NOW + timedelta(hours=2, minutes=30)
    league = create(client)
    assert records(client, league) == {"dana": (1, 2, 0, 24), BOT: (1, 2, 0, 24)}
    mine = {
        game["id"]: game["pick"]["points"]["total"]
        for game in client.get("/api/me/picks").json()["games"]
    }
    assert mine[games[2].id] + mine[games[3].id] == 24
    finish(games[0], "away")  # a corrected result from before the league
    assert records(client, league) == {"dana": (1, 2, 0, 22), BOT: (1, 2, 0, 22)}


def test_each_league_counts_from_its_own_creation(client, add_game, finish, clock):
    games = [add_game(hours=n, forecast=0.6) for n in (1, 3)]
    for game in games:
        pick(client, game)
        finish(game, "home")
    first = create(client)
    clock.time = NOW + timedelta(hours=2)
    second = create(client)
    assert records(client, first) == {"dana": (1, 2, 0, 20), BOT: (1, 2, 0, 20)}
    assert records(client, second) == {"dana": (1, 1, 0, 10), BOT: (1, 1, 0, 10)}


def test_a_late_joiner_brings_the_picks_since_the_league_began(
    client, make_client, add_game, finish, clock
):
    omer = make_client("omer")
    old, new = add_game(hours=1), add_game(hours=3)
    pick(omer, old)
    pick(omer, new)
    clock.time = NOW + timedelta(hours=2)
    league = create(client)
    finish(old, "home")
    finish(new, "home")
    clock.time = NOW + timedelta(days=3)
    join(omer, league["invite_code"])
    assert records(client, league)["omer"] == (1, 1, 0, 10)


def test_void_and_waiting_games_are_not_in_the_record(client, add_game, finish, db):
    league = create(client)
    games = [add_game(hours=n, forecast=0.7) for n in range(1, 8)]
    for game in games:
        pick(client, game)
    for game in games[:2] + games[5:6]:
        finish(game, "home")
    games[2].status, games[3].status, games[4].status = "cancelled", "postponed", "live"
    db.commit()
    dana, bot = table(client, league)
    # The cancelled game doesn't break the streak.
    assert dana["record"] == {"correct": 3, "wrong": 0, "points": 32, "accuracy": 1}
    assert dana["record"] == bot["record"]


def test_a_postponed_game_that_moves_past_the_creation_counts(client, add_game, finish, db, clock):
    game = add_game(hours=1, forecast=0.7)
    pick(client, game)
    game.status = "postponed"
    db.commit()
    clock.time = NOW + timedelta(hours=2)
    league = create(client)
    assert records(client, league)["dana"][1:] == (0, 0, 0)
    game.tipoff_at, game.status = NOW + timedelta(days=9), "scheduled"
    db.commit()
    finish(game, "home")
    assert records(client, league) == {"dana": (1, 1, 0, 10), BOT: (1, 1, 0, 10)}


def test_the_bot_picks_every_game_with_a_forecast(client, add_game, finish):
    league = create(client)
    results = ((0.5, "home"), (0.49, "away"), (0.9, "home"), (0.3, "home"), (None, "home"))
    for number, (forecast, winner) in enumerate(results, start=1):
        finish(add_game(hours=number, forecast=forecast), winner)
    # Three in a row, then a wrong one. Without a forecast it has no pick.
    assert records(client, league) == {BOT: (1, 3, 1, 32), "dana": (2, 0, 0, 0)}


def test_upset_points_and_nobody_elses_picks(client, make_client, add_game, finish):
    league = create(client)
    omer = make_client("omer")  # not in the league
    game = add_game(forecast=0.2)
    pick(client, game)
    pick(omer, game)
    finish(game, "home")
    assert records(client, league) == {"dana": (1, 1, 0, 15), BOT: (2, 0, 1, 0)}


def test_order_and_shared_places(client, add_users, give_picks, add_game, finish):
    """By points, then accuracy, then name ignoring case. Only points decide the place."""
    league = create(client)
    names = ("Zoe", "adam", "Bella", "cara", "Yael")
    zoe, adam, bella, cara, yael = add_users(*names, league=league)
    won, lost, last = add_game(hours=1), add_game(hours=2), add_game(hours=3, forecast=0.9)
    give_picks(zoe, [won])
    give_picks(adam, [won, lost])
    give_picks(bella, [won])
    give_picks(cara, [won, last])
    give_picks(yael, [lost])
    finish(won, "home")
    finish(lost, "away")
    finish(last, "home")
    assert [(row["rank"], row["username"]) for row in table(client, league)] == [
        (1, "cara"),  # 20 points
        (2, "Bella"),  # 10 points, 100%
        (2, BOT),
        (2, "Zoe"),
        (2, "adam"),  # 10 points, 50%
        (6, "Yael"),  # no points, 0%
        (6, "dana"),  # no picks
    ]


def test_table_equals_my_picks(client, add_game, finish):
    league = create(client)
    for number in range(1, 13):
        game = add_game(hours=number, forecast=0.3 + number / 30)
        pick(client, game, "home" if number % 3 else "away")
        finish(game, "away" if number % 5 == 0 else "home")
    points = records(client, league)["dana"][3]
    assert points == client.get("/api/me/picks").json()["points"] > 0


def test_the_number_of_queries_does_not_grow(app, client, add_users, give_picks, add_game):
    league = create(client)
    games = [add_game(hours=n, forecast=0.6) for n in range(1, 4)]

    def queries():
        statements = []

        def record(_connection, _cursor, statement, *_):
            statements.append(statement)

        event.listen(app.state.engine, "before_cursor_execute", record)
        try:
            table(client, league)
        finally:
            event.remove(app.state.engine, "before_cursor_execute", record)
        return len(statements)

    before = queries()
    for user in add_users(*(f"user{n}" for n in range(10)), league=league):
        give_picks(user, games)
    assert queries() == before


# Who sees what


def test_a_league_of_others_does_not_exist(client, make_client, add_game):
    league = create(client)
    omer = make_client("omer")
    game = add_game(hours=-1, status="live")
    for path in ("standings", f"games/{game.id}/picks", "games/nope/picks"):
        answers = [
            omer.get(f"/api/leagues/{league_id}/{path}")
            for league_id in (league["id"], 999, 0, -1, "abc", "1.0", "9" * 30)
        ]
        assert {answer.status_code for answer in answers} == {404}
        assert len({answer.text for answer in answers}) == 1
    assert friends_picks(client, league, "nope").status_code == 404


def test_friends_picks(client, make_client, add_game, clock):
    league = create(client)
    zoe, omer, stranger = make_client("Zoe"), make_client("omer"), make_client("stranger")
    join(zoe, league["invite_code"])
    join(omer, league["invite_code"])
    game, other = add_game(forecast=0.8), add_game()
    pick(zoe, game, "away")
    pick(client, game, "home")
    pick(stranger, game, "home")
    pick(omer, other, "home")
    clock.time = game.tipoff_at
    # By name, ignoring case. omer didn't pick, and the bot is not listed.
    expected = [{"username": "dana", "side": "home"}, {"username": "Zoe", "side": "away"}]
    for person in (client, zoe, omer):
        assert friends_picks(person, league, game.id).json() == expected


@pytest.mark.parametrize(
    ("status", "seconds", "visible"),
    [
        ("scheduled", -1, False),
        ("scheduled", 0, True),
        ("live", -1, True),
        ("final", 1, True),
        ("postponed", 1, False),
        ("cancelled", 1, False),
    ],
)
def test_picks_appear_when_the_game_starts(
    client, make_client, add_game, db, clock, status, seconds, visible
):
    league = create(client)
    omer = make_client("omer")
    join(omer, league["invite_code"])
    picked, empty = add_game(forecast=0.8), add_game(forecast=0.8)
    pick(client, picked)
    pick(omer, picked, "away")
    for game in (picked, empty):
        game.status, game.winner = status, "home" if status == "final" else None
    db.commit()
    clock.time = picked.tipoff_at + timedelta(seconds=seconds)
    answers = [friends_picks(client, league, game.id) for game in (picked, empty)]
    if visible:
        assert [len(answer.json()) for answer in answers] == [2, 0]
    else:
        assert {(answer.status_code, answer.json()["code"]) for answer in answers} == {
            (409, "not_started")
        }
        assert answers[0].text == answers[1].text  # doesn't even tell whether anyone picked


def test_nothing_shows_a_pick_or_forecast_before_the_start(client, make_client, add_game):
    """What omer sees must be the same whether or not dana picked and the bot has a forecast."""
    league = create(client)
    omer = make_client("omer")
    join(omer, league["invite_code"])

    def seen(game):
        paths = ("leagues", f"leagues/{league['id']}/standings", f"games/{game.id}", "me/picks")
        answers = [omer.get(f"/api/{path}").json() for path in paths]
        answers.append(friends_picks(omer, league, game.id).json())
        return json.dumps(answers).replace(game.id, "GAME")

    quiet = seen(add_game())
    game = add_game(forecast=0.1)
    pick(client, game, "home")
    assert seen(game) == quiet
