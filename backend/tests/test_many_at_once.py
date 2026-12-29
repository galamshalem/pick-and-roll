"""Many requests at the same moment: they wait their turn, and nobody hangs or gets a 500."""
# ruff: noqa: F811 (fixtures from another file)

import asyncio
import sqlite3
import threading
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from dataclasses import replace
from datetime import timedelta

import httpx2 as httpx
import pytest
from sqlalchemy import event, func, select

from app import auth, games
from app.errors import ApiError
from app.limits import WaitingLine
from app.main import create_app
from app.models import Pick
from tests.conftest import NOW, PASSWORD, ContractClient
from tests.test_league_pictures import address, plain
from tests.test_leagues import create
from tests.test_limits import SlowHasher, login, wait_until
from tests.test_players import LEBRON, espn, on_roster  # noqa: F401
from tests.test_teams import load  # noqa: F401

PLACES = 3


@pytest.fixture
def line(app):
    """The line for the database. Every test must leave it empty, with all places free."""
    line = app.state.database_line
    assert line.free == PLACES
    yield line
    assert (line.free, len(line._line)) == (PLACES, 0)
    assert app.state.engine.pool.checkedout() == 0


@pytest.fixture
def held(monkeypatch):
    """Requests for a game stop in the middle, with their connection, until `go_on`."""

    class Held:
        inside = 0
        go_on = threading.Event()

    held, lock, present = Held(), threading.Lock(), games.present
    held.go_on = threading.Event()

    def slow(*args):
        with lock:
            held.inside += 1
        assert held.go_on.wait(20)
        return present(*args)

    monkeypatch.setattr(games, "present", slow)
    yield held
    held.go_on.set()


def pick(client, game_id):
    return client.post(f"/api/games/{game_id}/pick", json={"side": "home"})


def cookie(client):
    return f"{auth.COOKIE}={client.cookies[auth.COOKIE]}"


# The line for the database


def test_only_a_few_use_the_database_and_the_rest_wait(app, client, add_game, held, line):
    """All 40 threads used to wait for a connection, while the requests that had one needed a
    thread to finish."""
    add_game(id="g")
    with ThreadPoolExecutor(60) as pool:
        answers = [pool.submit(client.get, "/api/games/g") for _ in range(60)]
        try:
            wait_until(lambda: held.inside == PLACES and len(line._line) == 60 - PLACES)
            assert app.state.engine.pool.checkedout() == PLACES
            # Docker still gets its answer, and the background threads get a connection.
            assert client.get("/api/health").status_code == 200
            with app.state.session_factory() as db:
                assert db.scalar(select(func.count(Pick.id))) == 0
        finally:
            held.go_on.set()
        assert [answer.result().status_code for answer in answers] == [200] * 60


def test_in_one_event_loop_like_the_real_server(app, client, add_game, line):
    for number in range(75):
        add_game(id=f"g{number}")
    headers = {"Cookie": cookie(client)}

    async def everybody():
        def browser(address):
            transport = httpx.ASGITransport(app, client=(address, 5))
            return httpx.AsyncClient(transport=transport, base_url="http://test", headers=headers)

        async with browser("192.0.2.1") as phone, browser("192.0.2.2") as laptop:
            picks = [
                phone.post(f"/api/games/g{number}/pick", json={"side": "home"})
                for number in range(75)
            ]
            pages = [laptop.get("/api/me/picks") for _ in range(75)]
            return await asyncio.gather(*picks, *pages)

    answers = asyncio.run(everybody())
    assert [answer.status_code for answer in answers] == [201] * 75 + [200] * 75


def test_too_long_is_a_503_and_nothing_is_saved(app, client, add_game, held, line, db):
    add_game(id="g")
    add_game(id="other")
    line.seconds = 0.05
    with ThreadPoolExecutor() as pool:
        first = [pool.submit(client.get, "/api/games/g") for _ in range(PLACES)]
        try:
            wait_until(lambda: held.inside == PLACES)
            refused = pick(client, "other")
            assert (refused.status_code, refused.json()["code"]) == (503, "backend_unavailable")
            assert db.scalar(select(func.count(Pick.id))) == 0
        finally:
            db.close()
            held.go_on.set()
        assert [answer.result().status_code for answer in first] == [200] * PLACES
    assert pick(client, "other").status_code == 201


def test_waiting_in_line_past_the_tip_off(client, clock, add_game, held, line):
    """What counts is when the pick is saved, not when it was sent."""
    add_game(id="g")
    with ThreadPoolExecutor() as pool:
        first = [pool.submit(client.get, "/api/games/g") for _ in range(PLACES)]
        try:
            wait_until(lambda: held.inside == PLACES)
            late = pool.submit(pick, client, "g")
            wait_until(lambda: len(line._line) == 1)
            clock.time = NOW + timedelta(hours=2)
        finally:
            held.go_on.set()
        assert late.result().json()["code"] == "game_locked"
        assert all(answer.result().status_code == 200 for answer in first)


def test_a_database_that_stays_locked(app, client, settings, add_game, line, db):
    add_game(id="g")
    db.close()
    app.state.engine.dispose()

    @event.listens_for(app.state.engine, "connect")
    def impatient(connection, _record):
        connection.execute("PRAGMA busy_timeout = 20")

    with closing(sqlite3.connect(settings.database_path)) as other:
        other.execute("BEGIN IMMEDIATE")
        refused = pick(client, "g")
        assert (refused.status_code, refused.json()["code"]) == (503, "backend_unavailable")
        other.rollback()
    assert db.scalar(select(func.count(Pick.id))) == 0
    db.close()
    assert pick(client, "g").status_code == 201


def test_errors_give_the_place_back(anonymous, client, add_game, line):
    add_game(id="g")
    for _ in range(PLACES + 1):
        assert anonymous.get("/api/leagues").status_code == 401
        assert client.get("/api/games/none").status_code == 404
        assert client.get("/api/games?date=never").status_code == 422
        assert login(anonymous).status_code == 401
    assert pick(client, "g").status_code == 201
    assert pick(client, "g").status_code == 409


# Slow things hold no place


def test_slow_logins_hold_no_place(app, client, line, monkeypatch):
    slow = SlowHasher()
    monkeypatch.setattr(auth, "hasher", slow)
    monkeypatch.setattr(auth, "hashing", WaitingLine(at_once=2, waiting=30, seconds=30))
    with ThreadPoolExecutor(20) as pool:
        visitors = [ContractClient(app, client=(f"192.0.2.{n}", 5)) for n in range(20)]
        answers = [pool.submit(login, visitor, "dana", PASSWORD) for visitor in visitors]
        try:
            wait_until(lambda: len(auth.hashing._line) == 18)
            wait_until(lambda: line.free == PLACES)
            assert app.state.engine.pool.checkedout() == 0
            assert client.get("/api/leagues").status_code == 200
        finally:
            slow.go_on.set()
        assert all(answer.result().status_code == 401 for answer in answers)


def test_a_visitor_who_waits_for_espn_holds_no_place(client, espn, on_roster, line):
    on_roster(LEBRON)
    espn.gate.clear()
    with ThreadPoolExecutor() as pool:
        pages = [pool.submit(client.get, f"/api/players/{LEBRON}") for _ in range(PLACES + 1)]
        try:
            wait_until(lambda: len(espn.requests) == 4 and line.free == PLACES)
            assert client.get("/api/leagues").status_code == 200
        finally:
            espn.gate.set()
        assert all(page.result().json()["career"] for page in pages)


SCOPE = {
    "type": "http",
    "asgi": {"version": "3.0"},
    "http_version": "1.1",
    "scheme": "http",
    "query_string": b"",
    "root_path": "",
    "client": ("192.0.2.1", 5),
    "server": ("test", 80),
}


def ask(app, method, path, client, receive, send):
    """One request, with full control over how the browser sends and reads."""
    scope = {
        **SCOPE,
        "method": method,
        "path": path,
        "raw_path": path.encode(),
        "headers": [(b"host", b"test"), (b"cookie", cookie(client).encode())],
    }
    return app(scope, receive, send)


def test_a_slow_upload_holds_no_place(app, client, line):
    path, free, answer = address(create(client)), [], []
    chunks = [plain()[:20], plain()[20:]]

    async def receive():
        free.append(line.free)
        body = chunks.pop(0)
        return {"type": "http.request", "body": body, "more_body": bool(chunks)}

    async def send(message):
        answer.append(message)

    asyncio.run(ask(app, "PUT", path, client, receive, send))
    assert answer[0]["status"] == 200
    assert free == [PLACES, PLACES]


def test_a_slow_reader_holds_no_place(app, client, line):
    free = []

    async def receive():
        return {"type": "http.request", "body": b""}

    async def send(_message):
        free.append((line.free, app.state.engine.pool.checkedout()))

    asyncio.run(ask(app, "GET", "/api/leagues", client, receive, send))
    assert free == [(PLACES, 0)] * 2


# Who goes away


def test_a_cancelled_request_gives_its_place_back(app, client, add_game, held, line):
    add_game(id="g")

    async def nothing(*_args):
        return {"type": "http.request", "body": b""}

    async def everybody():
        requests = [
            asyncio.create_task(ask(app, "GET", "/api/games/g", client, nothing, nothing))
            for _ in range(PLACES + 2)
        ]
        while held.inside < PLACES or len(line._line) < 2:
            await asyncio.sleep(0.005)
        for request in requests:  # in the middle of their work, and in line
            request.cancel()
        held.go_on.set()
        await asyncio.gather(*requests, return_exceptions=True)

    asyncio.run(everybody())
    assert client.get("/api/games/g").status_code == 200


def test_cancelled_at_the_moment_of_its_turn():
    async def try_it():
        line = WaitingLine(at_once=1, waiting=5, seconds=10)
        await line.enter()
        second, third = (asyncio.create_task(line.enter()) for _ in range(2))
        await asyncio.sleep(0)
        line.leave()  # it's the turn of the second, who hasn't noticed yet
        second.cancel()
        await asyncio.wait_for(third, 5)
        assert second.cancelled()
        assert (line.free, len(line._line)) == (0, 0)
        line.leave()
        assert line.free == 1

    asyncio.run(try_it())


def test_a_full_line_refuses_at_once():
    async def try_it():
        line = WaitingLine(at_once=1, waiting=1, seconds=10)
        await line.enter()
        waiting = asyncio.create_task(line.enter())
        await asyncio.sleep(0)
        with pytest.raises(ApiError) as refused:
            await line.enter()
        assert (refused.value.status, refused.value.code) == (503, "backend_unavailable")
        line.leave()
        await waiting

    asyncio.run(try_it())


# Many from one address


@pytest.fixture
def small_limit(monkeypatch):
    """Must come before `app`, which reads it once."""
    monkeypatch.setattr("app.main.MOST_OPEN_REQUESTS", 4)


def visitor(app, address, **headers):
    return ContractClient(app, client=(address, 5), headers=headers)


@pytest.fixture
def full(small_limit, app, client, add_game, held, line):
    """192.0.2.1 has all its four requests open."""
    add_game(id="g")
    visitors = [visitor(app, "192.0.2.1") for _ in range(4)]
    for one in visitors:
        one.cookies = client.cookies
    with ThreadPoolExecutor() as pool:
        answers = [pool.submit(one.get, "/api/games/g") for one in visitors]
        try:
            wait_until(lambda: held.inside == PLACES and len(line._line) == 1)
            yield
        finally:
            held.go_on.set()
        assert [answer.result().status_code for answer in answers] == [200] * 4


def test_one_address_can_not_fill_the_line(small_limit, app, full, line, held):
    refused = visitor(app, "192.0.2.1").get("/api/leagues")
    assert (refused.status_code, refused.json()["code"]) == (503, "backend_unavailable")
    assert "your connection" in refused.json()["message"]
    # A header can't be used to look like someone else, and health is always answered.
    pretender = visitor(app, "192.0.2.1", **{"X-Forwarded-For": "198.51.100.7"})
    assert pretender.get("/api/leagues").status_code == 503
    assert pretender.get("/api/health").status_code == 200
    assert len(line._line) == 1
    held.go_on.set()
    # Somebody else, and later the same address.
    assert visitor(app, "198.51.100.7").get("/api/leagues").status_code == 401
    wait_until(lambda: visitor(app, "192.0.2.1").get("/api/leagues").status_code == 401)


def test_behind_caddy_the_real_visitor_counts(small_limit, settings, clock):
    """The last address in the header is the one Caddy wrote, whatever the visitor put before it."""
    app = create_app(replace(settings, trust_forwarded_for=True), clock)
    seen, both = [], asyncio.Event()

    async def ask_from(forwarded):
        async def receive():  # the body never comes until we let it
            await both.wait()
            return {"type": "http.disconnect"}

        async def send(message):
            seen.append((forwarded, message.get("status")))

        scope = {
            **SCOPE,
            "method": "POST",
            "path": "/api/auth/login",
            "raw_path": b"/api/auth/login",
            "headers": [(b"x-forwarded-for", forwarded.encode())],
        }
        await app(scope, receive, send)

    async def everybody():
        waiting = [
            asyncio.create_task(ask_from(f"10.0.0.{number}, 192.0.2.1")) for number in range(4)
        ]
        await asyncio.sleep(0)
        await ask_from("203.0.113.9, 192.0.2.1")
        assert seen[0] == ("203.0.113.9, 192.0.2.1", 503)
        other = asyncio.create_task(ask_from("192.0.2.1, 203.0.113.9"))
        await asyncio.sleep(0)
        assert not other.done()
        # They all hang up while they are still sending, and their places come back.
        both.set()
        await asyncio.gather(*waiting, other, return_exceptions=True)
        seen.clear()
        await ask_from("192.0.2.1")
        assert seen[0][1] != 503

    asyncio.run(everybody())
    app.state.engine.dispose()


def test_a_cancelled_request_no_longer_counts_for_its_address(small_limit, app, client):
    async def everybody():
        async def never():
            await asyncio.sleep(60)

        async def nothing(_message):
            pass

        path = address(create(client))
        for _ in range(3):
            uploads = [
                asyncio.create_task(ask(app, "PUT", path, client, never, nothing)) for _ in range(4)
            ]
            done, waiting = await asyncio.wait(uploads, timeout=0.2)
            assert not done and len(waiting) == 4
            for upload in uploads:
                upload.cancel()
            await asyncio.gather(*uploads, return_exceptions=True)

    asyncio.run(everybody())
    assert client.get("/api/leagues").status_code == 200
