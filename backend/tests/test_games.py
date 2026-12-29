from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from app.espn.saving import mark_done
from app.models import Pick
from tests.conftest import NOW


def pick(client, game, side="home"):
    return client.post(f"/api/games/{game.id}/pick", json={"side": side})


def logo(name):
    return f"https://a.espncdn.com/combiner/i?img=/i/teamlogos/nba/500/{name}.png&w=96&h=96"


def test_game_shape(client, add_game):
    add_game(id="1", neutral_site=True)
    assert client.get("/api/games/1").json() == {
        "id": "1",
        "date": "2026-12-25",
        "tipoff_at": "2026-12-25T17:00:00Z",
        "status": "scheduled",
        "picks_open": True,
        "revealed": False,
        "neutral_site": True,
        "home": {
            "id": "18", "abbreviation": "NY", "name": "New York Knicks", "wins": 0, "losses": 0,
            "logo_url": logo("ny"),
        },
        "away": {
            "id": "24", "abbreviation": "SA", "name": "San Antonio Spurs", "wins": 0, "losses": 0,
            "logo_url": logo("sa"),
        },
        "home_score": None,
        "away_score": None,
        "winner": None,
        "pick": None,
        "bot": None,
    }  # fmt: skip


def test_unknown_game(client):
    assert client.get("/api/games/nope").json()["code"] == "not_found"
    response = client.post("/api/games/nope/pick", json={"side": "home"})
    assert response.status_code == 404


def test_games_are_ordered_by_tipoff_then_id(client, add_game):
    add_game(id="3", hours=4)
    add_game(id="2", hours=2)
    add_game(id="1", hours=4)
    games = client.get("/api/games", params={"date": "2026-12-25"}).json()["games"]
    assert [game["id"] for game in games] == ["2", "1", "3"]


def test_default_day_is_today_in_new_york(client, add_game, clock):
    # 03:30 UTC on the 26th is still the evening of the 25th in New York.
    add_game(id="late", tipoff_at=datetime(2026, 12, 26, 3, 30, tzinfo=UTC))
    clock.time = datetime(2026, 12, 26, 4, 59, tzinfo=UTC)
    day = client.get("/api/games").json()
    assert day["date"] == "2026-12-25"
    assert [game["id"] for game in day["games"]] == ["late"]
    clock.time = datetime(2026, 12, 26, 5, 0, tzinfo=UTC)
    assert client.get("/api/games").json() == {
        "date": "2026-12-26",
        "has_schedule": False,
        "games": [],
    }


@pytest.mark.parametrize("day", ["", "tomorrow", "2026-02-30", "20261225", "1766620800"])
def test_bad_date(client, day):
    assert client.get("/api/games", params={"date": day}).status_code == 422


def has_schedule(client, day=None):
    return client.get("/api/games", params={"date": day} if day else {}).json()["has_schedule"]


FAR = ["0001-01-01", "1969-12-31", "9999-12-31"]


def test_no_schedule_in_an_empty_database(client):
    assert [has_schedule(client, day) for day in (None, *FAR)] == [False] * 4


def test_schedule_from_the_first_to_the_last_game(client, add_game):
    # Late on the 28th in New York, and already the 29th in UTC.
    add_game(tipoff_at=datetime(2026, 12, 29, 3, tzinfo=UTC))
    assert has_schedule(client, "2026-12-28")
    assert not has_schedule(client, "2026-12-29")
    add_game()
    days = ["2026-12-24", "2026-12-25", "2026-12-26", "2026-12-28", "2026-12-29", *FAR]
    assert [has_schedule(client, day) for day in days] == [False, True, True, True] + [False] * 4


def test_after_the_last_game_nothing_is_known_yet(client, make_client, db, add_game, clock):
    """Also in a complete month: the play-in and the playoffs get their dates later."""
    mark_done(db, "games:202704", NOW)
    add_game(tipoff_at=datetime(2027, 4, 11, 19, tzinfo=UTC))
    days = ["2027-04-01", "2027-04-11", "2027-04-12", "2027-04-30"]
    assert [has_schedule(client, day) for day in days] == [True, True, False, False]
    clock.time = datetime(2027, 4, 14, 3, 59, tzinfo=UTC)  # still the 13th in New York
    client = make_client("later")  # the first login has ended by now
    days = ["2027-04-12", "2027-04-13", "2027-04-14"]
    assert [has_schedule(client, day) for day in days] == [True, True, False]


def test_schedule_of_a_complete_month(make_client, db, clock):
    mark_done(db, "games:202702", NOW)
    mark_done(db, "injuries", NOW)
    db.commit()
    clock.time = datetime(2027, 3, 15, 12, tzinfo=UTC)
    client = make_client("dana")
    days = ["2027-01-31", "2027-02-01", "2027-02-28", "2027-03-01", "2026-02-10", *FAR]
    assert [has_schedule(client, day) for day in days] == [False, True, True] + [False] * 5


def test_lock_pick(client, add_game):
    game = add_game(forecast=0.7)
    response = pick(client, game, "away")
    assert response.status_code == 201
    body = response.json()
    assert body["pick"] == {
        "side": "away",
        "locked_at": "2026-12-25T15:00:00Z",
        "result": "pending",
        "points": None,
        "streak": None,
        "points_after": None,
    }
    assert body["bot"] == {
        "side": "home",
        "home_win_probability": 0.7,
        "reasons": ["Home court"],
    }
    assert client.get(f"/api/games/{game.id}").json() == body


@pytest.mark.parametrize("body", [{}, {"side": "draw"}, {"side": None}])
def test_bad_side(client, add_game, body):
    assert client.post(f"/api/games/{add_game().id}/pick", json=body).status_code == 422


def test_pick_is_final(client, add_game):
    game = add_game()
    pick(client, game, "home")
    response = pick(client, game, "away")
    assert response.status_code == 409
    assert response.json()["code"] == "already_picked"
    assert client.get(f"/api/games/{game.id}").json()["pick"]["side"] == "home"


def test_database_allows_one_pick(client, add_game, db):
    game = add_game()
    pick(client, game)
    db.add(Pick(user_id=1, game_id=game.id, side="away", locked_at=NOW))
    with pytest.raises(IntegrityError):
        db.commit()


def test_simultaneous_picks(client, add_game, db):
    game = add_game()
    with ThreadPoolExecutor(8) as pool:
        responses = list(pool.map(lambda _: pick(client, game), range(8)))
    assert sorted(response.status_code for response in responses) == [201] + [409] * 7
    assert db.scalar(select(func.count(Pick.id))) == 1


def test_server_clock_decides(client, add_game, clock):
    first, second = add_game(), add_game()
    clock.time = first.tipoff_at - timedelta(microseconds=1)
    assert pick(client, first).status_code == 201
    clock.time = second.tipoff_at
    response = pick(client, second)
    assert response.status_code == 409
    assert response.json()["code"] == "game_locked"


@pytest.mark.parametrize("status", ["live", "final", "postponed", "cancelled"])
def test_locked_before_the_planned_tipoff(client, add_game, status):
    game = add_game(status=status, winner="home" if status == "final" else None)
    assert pick(client, game).json()["code"] == "game_locked"


def test_postponed_game_opens_again_with_a_new_date(client, add_game, db):
    game = add_game(status="postponed")
    assert pick(client, game).json()["code"] == "game_locked"
    game.tipoff_at, game.status = NOW + timedelta(days=20), "scheduled"
    db.commit()
    assert pick(client, game).status_code == 201


# When the bot's forecast may be seen


def bot_of(client, game):
    single = client.get(f"/api/games/{game.id}").json()["bot"]
    day = client.get("/api/games", params={"date": str(game.date)}).json()["games"]
    assert [row["bot"] for row in day if row["id"] == game.id] == [single]
    return single


def test_forecast_is_hidden_until_i_pick(client, make_client, add_game):
    game = add_game(forecast=0.3)
    other = make_client("omer")
    assert bot_of(client, game) is None
    pick(other, game)
    assert bot_of(client, game) is None  # someone else's pick changes nothing
    assert client.get(f"/api/games/{game.id}").json()["pick"] is None
    assert bot_of(other, game)["side"] == "away"


def test_forecast_appears_at_tipoff(client, add_game, clock):
    game = add_game(forecast=0.5)
    clock.time = game.tipoff_at - timedelta(seconds=1)
    assert bot_of(client, game) is None
    clock.time = game.tipoff_at
    assert bot_of(client, game)["side"] == "home"


@pytest.mark.parametrize(
    ("status", "visible"),
    [("live", True), ("final", True), ("postponed", False), ("cancelled", False)],
)
def test_forecast_without_a_pick(client, add_game, status, visible):
    winner = "home" if status == "final" else None
    game = add_game(hours=-1, forecast=0.6, status=status, winner=winner)
    assert (bot_of(client, game) is not None) == visible


def test_no_forecast(client, add_game):
    game = add_game()
    assert pick(client, game).json()["bot"] is None


# My picks


def test_my_picks(client, make_client, add_game):
    games = [add_game(hours=hours) for hours in (3, 1, 2)]
    not_picked = add_game(hours=4)
    pick(make_client("omer"), not_picked)
    assert client.get("/api/me/picks").json() == {
        "total": 0,
        "points": 0,
        "sources": dict.fromkeys(
            ("correct_picks", "upsets", "heat_checks"), {"count": 0, "points": 0}
        ),
        "games": [],
    }
    for game in games:
        pick(client, game)

    def ids(**params):
        page = client.get("/api/me/picks", params=params).json()
        assert page["total"] == 3
        return [game["id"] for game in page["games"]]

    assert ids() == [games[0].id, games[2].id, games[1].id]
    first = client.get("/api/me/picks").json()["games"][0]
    assert (first["home"]["logo_url"], first["away"]["logo_url"]) == (logo("ny"), logo("sa"))
    assert ids(limit=1, offset=1) == [games[2].id]
    assert ids(offset=3) == []
    assert ids(offset=10**30) == []


@pytest.mark.parametrize("params", [{"limit": 0}, {"limit": 101}, {"offset": -1}])
def test_bad_page(client, params):
    assert client.get("/api/me/picks", params=params).status_code == 422


@pytest.mark.parametrize(
    ("status", "seconds", "is_open"),
    [
        ("scheduled", -1, True),
        ("scheduled", 0, False),
        ("scheduled", 1, False),
        ("live", -1, False),
        ("live", 1, False),
        ("final", 1, False),
        ("postponed", -1, False),
        ("postponed", 1, False),
        ("cancelled", -1, False),
        ("cancelled", 1, False),
    ],
)
def test_picks_open_is_what_a_pick_meets(
    client, make_client, add_game, clock, status, seconds, is_open
):
    winner = "home" if status == "final" else None
    game = add_game(status=status, winner=winner)
    other = make_client("omer")
    clock.time = game.tipoff_at + timedelta(seconds=seconds)
    url = f"/api/games/{game.id}"
    assert client.get(url).json()["picks_open"] is is_open
    day = client.get("/api/games", params={"date": str(game.date)}).json()["games"]
    assert [listed["picks_open"] for listed in day] == [is_open]

    response = pick(client, game)
    assert response.status_code == (201 if is_open else 409)
    if is_open:  # the same for who picked and who didn't
        assert response.json()["picks_open"] is True
        assert client.get(url).json()["picks_open"] is True
        assert client.get("/api/me/picks").json()["games"][0]["picks_open"] is True
    assert other.get(url).json()["picks_open"] is is_open


def test_a_picked_game_closes_at_tipoff(client, add_game, clock):
    game = add_game()
    pick(client, game)
    clock.time = game.tipoff_at
    assert client.get("/api/me/picks").json()["games"][0]["picks_open"] is False
