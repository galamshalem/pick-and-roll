"""Leaving, renaming and deleting a league, and who manages it."""

from datetime import timedelta

import pytest
from sqlalchemy import event, select

from app import leagues
from app.models import League, LeagueMember, Pick
from tests.test_games import pick
from tests.test_leagues import (
    add_users,  # noqa: F401
    create,
    friends_picks,
    join,
    records,
    table,
    together,
)


def leave(client, league):
    return client.post(f"/api/leagues/{league['id']}/leave")


def rename(client, league, name="New name"):
    return client.patch(f"/api/leagues/{league['id']}", json={"name": name})


def delete(client, league):
    return client.delete(f"/api/leagues/{league['id']}")


def managed(client):
    """{league name: whether I manage it}"""
    return {league["name"]: league["is_manager"] for league in client.get("/api/leagues").json()}


def saved(db):
    """The ids of all leagues, and all (league id, user id) of the members."""
    db.rollback()
    members = db.execute(select(LeagueMember.league_id, LeagueMember.user_id))
    return set(db.scalars(select(League.id))), {tuple(row) for row in members}


def all_picks(db):
    db.rollback()
    return db.execute(select(Pick.id, Pick.user_id, Pick.game_id, Pick.side, Pick.locked_at)).all()


@pytest.fixture
def omer(make_client):
    return make_client("omer")


@pytest.fixture
def noa(make_client):
    return make_client("noa")


@pytest.fixture
def league(client, omer, noa, clock):
    """dana's league. omer joined a minute later, and noa after another minute."""
    league = create(client)
    for person in (omer, noa):
        clock.time += timedelta(minutes=1)
        assert join(person, league["invite_code"]).status_code == 200
    clock.time += timedelta(minutes=1)
    return {**league, "member_count": 3}


# Who manages it


def test_the_creator_manages_it(client, omer, noa, league):
    assert [managed(person) for person in (client, omer, noa)] == [
        {"Friends": True},
        {"Friends": False},
        {"Friends": False},
    ]


def test_every_answer_says_whether_i_manage_it(client, omer, league):
    for person, manages in ((client, True), (omer, False)):
        answers = [
            person.get("/api/leagues").json()[0],
            join(person, league["invite_code"]).json(),
            person.get(f"/api/leagues/{league['id']}/standings").json()["league"],
        ]
        assert answers == [{**league, "is_manager": manages}] * 3
    assert rename(client, league, "Friends").json() == league


def test_then_the_longest_member(client, omer, noa, league):
    assert leave(client, league).status_code == 204
    assert (managed(omer), managed(noa)) == ({"Friends": True}, {"Friends": False})
    assert rename(noa, league).status_code == 403
    assert rename(omer, league).status_code == 200


def test_a_creator_who_returns_is_the_newest(client, omer, noa, league):
    leave(client, league)
    back = join(client, league["invite_code"]).json()
    assert (back["member_count"], back["is_manager"]) == (3, False)
    assert delete(client, league).status_code == 403
    leave(omer, league)
    assert (managed(client), managed(noa)) == ({"Friends": False}, {"Friends": True})
    leave(noa, league)
    assert managed(client) == {"Friends": True}


def test_joined_at_the_same_moment(client, omer, noa):
    """The account that was made first."""
    league = create(client)
    join(noa, league["invite_code"])
    join(omer, league["invite_code"])
    leave(client, league)
    assert (managed(omer), managed(noa)) == ({"Friends": True}, {"Friends": False})


def test_the_list_needs_no_query_per_league(app, client, omer, clock):
    def queries():
        statements = []

        def record(_connection, _cursor, statement, *_):
            statements.append(statement)

        event.listen(app.state.engine, "before_cursor_execute", record)
        try:
            client.get("/api/leagues")
        finally:
            event.remove(app.state.engine, "before_cursor_execute", record)
        return len(statements)

    create(client, "Mine")
    before = queries()
    theirs = create(omer, "Theirs")
    clock.time += timedelta(minutes=1)
    join(client, theirs["invite_code"])
    for number in range(5):
        create(client, f"Mine {number}")
    assert queries() == before
    mine = {f"Mine {number}": True for number in range(5)}
    assert managed(client) == {"Mine": True, "Theirs": False, **mine}


# Leave


def test_leave(client, omer, noa, league, add_game, clock, db):
    game = add_game(hours=1)
    for person in (client, omer, noa):
        pick(person, game)
    clock.time = game.tipoff_at
    before = all_picks(db)
    response = leave(omer, league)
    assert (response.status_code, response.content) == (204, b"")
    assert set(records(client, league)) == {"dana", "noa", "Sixth Man"}
    names = [row["username"] for row in friends_picks(client, league, game.id).json()]
    assert names == ["dana", "noa"]
    assert client.get("/api/leagues").json()[0]["member_count"] == 2
    assert omer.get("/api/leagues").json() == []
    assert omer.get("/api/me/picks").json()["total"] == 1
    assert all_picks(db) == before


def test_someone_who_returns_has_the_same_points(client, omer, league, add_game, finish, clock):
    games = [add_game(hours=n) for n in (1, 2, 3)]
    for game in games:
        pick(omer, game)
    finish(games[0], "home")
    finish(games[1], "home")
    before = records(client, league)["omer"]
    assert before[3] == 20
    leave(omer, league)
    clock.time += timedelta(days=2)
    join(omer, league["invite_code"])
    assert records(client, league)["omer"] == before
    finish(games[2], "home")  # was played while they were away
    assert records(client, league)["omer"][3] == 32


def everything(client, league, game):
    """Every way to reach a league by its id."""
    return [
        leave(client, league),
        rename(client, league),
        rename(client, league, ""),
        delete(client, league),
        client.get(f"/api/leagues/{league['id']}/standings"),
        friends_picks(client, league, game.id),
    ]


def test_former_members_and_strangers_find_nothing(client, omer, make_client, league, add_game):
    game = add_game(hours=-1, status="live")
    leave(omer, league)
    stranger = make_client("stranger")
    missing = {"id": 999}
    answers = [
        [(answer.status_code, answer.text) for answer in everything(person, which, game)]
        for person, which in ((omer, league), (stranger, league), (stranger, missing))
    ]
    assert answers[0] == answers[1] == answers[2]
    # A bad name is refused before anyone looks for the league, so it tells nothing either.
    assert [status for status, _ in answers[0]] == [404, 404, 422, 404, 404, 404]
    assert client.get("/api/leagues").json()[0]["name"] == "Friends"


@pytest.mark.parametrize("league_id", ["0", "-1", "abc", "9" * 30])
def test_impossible_ids(client, league_id):
    for answer in (
        leave(client, {"id": league_id}),
        rename(client, {"id": league_id}),
        delete(client, {"id": league_id}),
    ):
        assert (answer.status_code, answer.json()["code"]) == (404, "not_found")


def test_the_last_person_takes_the_league_along(client, omer, noa, league, db):
    other = create(client, "Stays")
    for person in (client, omer, noa):
        assert leave(person, league).status_code == 204
    assert saved(db) == ({other["id"]}, {(other["id"], 1)})
    assert join(noa, league["invite_code"]).status_code == 404
    assert create(client, "Newer")["id"] > other["id"]


def test_leaving_makes_room_in_a_full_league(client, omer, noa, add_users):  # noqa: F811
    league = create(client)
    add_users(*(f"user{n}" for n in range(18)), league=league)
    join(omer, league["invite_code"])
    assert join(noa, league["invite_code"]).json()["code"] == "league_full"
    leave(omer, league)
    assert join(noa, league["invite_code"]).json()["member_count"] == 20
    assert join(omer, league["invite_code"]).json()["code"] == "league_full"


@pytest.mark.parametrize("action", [leave, delete])
def test_leaving_makes_room_for_another_league(client, omer, action):
    mine = [create(client) for _ in range(20)]
    extra = create(omer)
    assert join(client, extra["invite_code"]).json()["code"] == "too_many_leagues"
    assert action(client, mine[7]).status_code == 204
    assert join(client, extra["invite_code"]).status_code == 200
    assert client.post("/api/leagues", json={"name": "x"}).json()["code"] == "too_many_leagues"


# Rename


def test_rename(client, omer, league, clock):
    clock.time += timedelta(days=3)
    response = rename(client, league, "  Sunday crew\n")
    renamed = {**league, "name": "Sunday crew"}  # the same id, code and date
    assert (response.status_code, response.json()) == (200, renamed)
    assert client.get("/api/leagues").json() == [renamed]
    assert join(omer, league["invite_code"]).json() == {**renamed, "is_manager": False}


@pytest.mark.parametrize("body", [{}, *({"name": n} for n in ("", " \t", "x" * 51, None, 7))])
def test_bad_new_name(client, body):
    league = create(client)
    assert client.patch(f"/api/leagues/{league['id']}", json=body).status_code == 422
    assert client.get("/api/leagues").json() == [league]


@pytest.mark.parametrize("action", [rename, delete])
def test_only_the_manager(client, omer, league, action):
    response = action(omer, league)
    assert (response.status_code, response.json()["code"]) == (403, "not_manager")
    assert client.get("/api/leagues").json() == [league]


# Delete


def test_delete(client, omer, noa, league, add_game, finish, db):
    game = add_game(hours=1)
    for person in (client, omer):
        pick(person, game)
    finish(game, "home")
    other = create(omer, "Stays")
    join(client, other["invite_code"])
    before = all_picks(db)
    points = [person.get("/api/me/picks").json() for person in (client, omer)]
    response = delete(client, league)
    assert (response.status_code, response.content) == (204, b"")
    assert saved(db) == ({other["id"]}, {(other["id"], 1), (other["id"], 2)})
    assert noa.get("/api/leagues").json() == []
    assert join(noa, league["invite_code"]).status_code == 404
    assert all_picks(db) == before
    assert [person.get("/api/me/picks").json() for person in (client, omer)] == points
    assert delete(client, league).status_code == 404


# Two requests together


@pytest.fixture
def just_before_the_lock(monkeypatch):
    """Something else happens after a request has arrived and before it gets the write lock."""

    def happen(action):
        lock = leagues._lock

        def late_lock(db):
            monkeypatch.setattr(leagues, "_lock", lock)
            assert action().status_code == 204
            lock(db)

        monkeypatch.setattr(leagues, "_lock", late_lock)

    return happen


def test_joining_just_after_the_last_one_left(client, omer, db, just_before_the_lock):
    league = create(client)
    just_before_the_lock(lambda: leave(client, league))
    assert join(omer, league["invite_code"]).status_code == 404
    assert saved(db) == (set(), set())


@pytest.mark.parametrize("action", [rename, delete, leave])
@pytest.mark.parametrize("first", [leave, delete])
def test_changing_a_league_i_am_no_longer_in(
    client, omer, league, db, just_before_the_lock, first, action
):
    just_before_the_lock(lambda: first(client, league))
    assert action(client, league).status_code == 404
    if first is delete:
        assert saved(db) == (set(), set())
    else:
        assert omer.get("/api/leagues").json() == [{**league, "member_count": 2}]


def test_becoming_the_manager_just_in_time(client, omer, league, just_before_the_lock):
    just_before_the_lock(lambda: leave(client, league))
    assert rename(omer, league).json()["is_manager"] is True


@pytest.mark.parametrize("action", [leave, delete])
def test_table_of_a_league_that_goes_away_meanwhile(app, client, league, action):
    """Between finding the league and reading its members."""
    done = []

    def interrupt(_connection, _cursor, statement, *_):
        if not done and "FROM users JOIN league_members" in " ".join(statement.split()):
            done.append(True)
            assert action(client, league).status_code == 204

    event.listen(app.state.engine, "before_cursor_execute", interrupt)
    try:
        response = client.get(f"/api/leagues/{league['id']}/standings")
    finally:
        event.remove(app.state.engine, "before_cursor_execute", interrupt)
    assert done
    assert response.status_code == 404


def test_the_last_two_leave_together(client, omer, db):
    for _ in range(10):
        league = create(client)
        join(omer, league["invite_code"])
        both = [lambda league=league, p=person: leave(p, league) for person in (client, omer)]
        assert together(both) == [204, 204]
        assert saved(db) == (set(), set())


def test_joining_while_the_last_one_leaves(client, omer, db):
    for _ in range(10):
        league = create(client)
        calls = [
            lambda league=league: leave(client, league),
            lambda league=league: join(omer, league["invite_code"]),
        ]
        statuses = together(calls)
        if statuses == [200, 204]:
            assert saved(db) == ({league["id"]}, {(league["id"], 2)})
            assert [row["is_me"] for row in table(omer, league)].count(True) == 1
            leave(omer, league)
        else:
            assert statuses == [204, 404]
        assert saved(db) == (set(), set())


def test_the_manager_leaves_while_changing_the_league(client, omer, db):
    for change in (rename, delete) * 5:
        league = create(client)
        join(omer, league["invite_code"])
        calls = [
            lambda league=league: leave(client, league),
            lambda league=league, change=change: change(client, league),
        ]
        statuses = together(calls)
        assert statuses in ([200, 204], [204, 404])
        ids, members = saved(db)
        assert members in (set(), {(league["id"], 2)})
        assert ids == {league_id for league_id, _ in members}
        if members:
            leave(omer, league)
