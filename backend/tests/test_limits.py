"""Limits on guessing passwords and league codes, and on calculating many passwords at once."""

import asyncio
import logging
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import timedelta

import pytest
from argon2.exceptions import VerifyMismatchError
from starlette.requests import Request

from app import auth
from app.limits import LOGIN, Attempts, WaitingLine, visitor_address
from app.main import create_app
from tests.conftest import PASSWORD, ContractClient, account
from tests.test_leagues import create, join

HOME, SCHOOL = "192.0.2.1", "198.51.100.7"
MINUTE = timedelta(minutes=1)


class FastHasher:
    """Remembers what it was asked, and doesn't take the time and memory of the real one."""

    def __init__(self):
        self.checked = []

    def hash(self, password):
        return f"hash of {password}"

    def verify(self, password_hash, password):
        self.checked.append(password_hash)
        if password_hash != f"hash of {password}":
            raise VerifyMismatchError
        return True


@pytest.fixture(autouse=True)
def hasher(monkeypatch):
    fast = FastHasher()
    monkeypatch.setattr(auth, "hasher", fast)
    monkeypatch.setattr(auth, "_UNKNOWN_USER_HASH", "hash of nothing")
    return fast


@pytest.fixture
def visit(app):
    """A browser at some internet address."""
    return lambda address=HOME, **options: ContractClient(app, client=(address, 5), **options)


def login(browser, name="dana", password="a-wrong-password"):
    body = {"email": f"{name}@example.com", "password": password}
    return browser.post("/api/auth/login", json=body)


def right(browser, name="dana"):
    return login(browser, name, PASSWORD)


def change(browser, current="a-wrong-password", new=PASSWORD):
    body = {"current_password": current, "new_password": new}
    return browser.post("/api/auth/password", json=body)


def register(browser, name):
    return browser.post("/api/auth/register", json=account(name))


def statuses(answers):
    return [answer.status_code for answer in answers]


def refused(answer, minutes):
    assert answer.status_code == 429
    unit = "minute" if minutes == 1 else "minutes"
    assert answer.json() == {
        "code": "too_many_attempts",
        "message": f"Too many attempts. Try again in {minutes} {unit}.",
    }
    return True


# Login


def test_one_email_from_one_address(client, visit, clock, hasher):
    assert statuses(login(visit()) for _ in range(10)) == [401] * 10
    checked = len(hasher.checked)
    # The right password is refused too, or the wait would tell when a guess is right.
    for answer in (login(visit()), right(visit()), login(visit(), "DANA")):
        assert refused(answer, 15)
        assert answer.headers["Retry-After"] == "900"
        assert "set-cookie" not in answer.headers
    assert len(hasher.checked) == checked
    assert login(visit(SCHOOL)).status_code == 401
    assert login(visit(), "omer").status_code == 401

    clock.time += 14 * MINUTE + timedelta(seconds=59)
    late = right(visit())
    assert refused(late, 1)
    assert late.headers["Retry-After"] == "1"
    clock.time += timedelta(seconds=1)  # refused tries didn't make it longer
    assert right(visit()).status_code == 200


def test_the_window_slides(client, visit, clock):
    for _ in range(10):
        login(visit())
        clock.time += MINUTE
    assert refused(login(visit()), 5)
    clock.time += 5 * MINUTE
    assert login(visit()).status_code == 401  # only the first try is over
    assert refused(login(visit()), 1)


def test_nine_wrong_and_then_right(client, visit):
    """A right password forgets the wrong ones for this email at this address."""
    for _ in range(3):
        assert statuses(login(visit()) for _ in range(9)) == [401] * 9
        assert right(visit()).status_code == 200


def test_a_right_password_forgets_nothing_for_the_address(client, make_client, visit):
    """Otherwise an account of your own would allow guessing without end."""
    for number in range(50):
        assert login(visit(), f"user{number}").status_code == 401
        if number % 10 == 0 and number:
            assert right(visit()).status_code == 200
    assert refused(right(visit()), 15)
    assert right(visit(SCHOOL)).status_code == 200


def test_right_passwords_are_not_counted(client, visit):
    assert statuses(right(visit()) for _ in range(60)) == [200] * 60


def test_one_email_from_everywhere(client, visit, clock):
    addresses = [f"192.0.2.{number}" for number in range(10)]
    answers = [login(visit(address)) for address in addresses for _ in range(5)]
    assert statuses(answers) == [401] * 50
    assert refused(right(visit(SCHOOL)), 60)
    assert client.get("/api/auth/me").status_code == 200  # stays logged in
    clock.time += 60 * MINUTE - timedelta(seconds=1)
    assert refused(right(visit(SCHOOL)), 1)
    clock.time += timedelta(seconds=1)
    assert right(visit(SCHOOL)).status_code == 200


def test_the_longest_wait_is_told(client, visit):
    for number in range(4):
        statuses(login(visit(f"192.0.2.{number + 10}")) for _ in range(10))
    statuses(login(visit()) for _ in range(10))
    assert refused(login(visit()), 60)


def test_an_unknown_email_gets_the_same_answers(client, visit, hasher):
    known, unknown = [], []
    for name, answers in (("dana", known), ("nobody", unknown)):
        before = len(hasher.checked)
        for _ in range(12):
            answer = login(visit(), name)
            answers.append((answer.status_code, answer.text, answer.headers.get("Retry-After")))
        assert len(hasher.checked) == before + 10  # the slow part, equally often
    assert known == unknown


def test_invalid_requests_are_not_counted(client, visit):
    for _ in range(60):
        assert login(visit(), password="short").status_code == 422
    assert right(visit()).status_code == 200


def test_tries_at_the_same_moment(client, visit, hasher, monkeypatch):
    monkeypatch.setattr(auth, "hashing", WaitingLine(at_once=2, waiting=100, seconds=30))
    before = len(hasher.checked)
    with ThreadPoolExecutor(40) as pool:
        answers = list(pool.map(lambda _: login(visit()), range(40)))
    assert sorted(statuses(answers)) == [401] * 10 + [429] * 30
    assert len(hasher.checked) == before + 10


# Changing the password


def test_wrong_current_password(client, make_client, visit, clock, hasher):
    omer = make_client("omer")
    assert statuses(change(client) for _ in range(10)) == [400] * 10
    checked = len(hasher.checked)
    assert refused(change(client), 15)
    assert refused(change(client, PASSWORD), 15)
    assert len(hasher.checked) == checked
    assert client.get("/api/auth/me").status_code == 200
    assert change(omer).status_code == 400
    other = visit()
    assert right(other).status_code == 200  # logging in has its own limits
    assert refused(change(other, PASSWORD), 15)  # one person, in every browser
    clock.time += 15 * MINUTE
    assert change(client, PASSWORD).status_code == 204


def test_a_right_change_is_not_counted(client):
    assert statuses(change(client, PASSWORD) for _ in range(12)) == [204] * 12


# Registration


@pytest.fixture
def real_rules(settings, clock):
    app = create_app(replace(settings, registrations_per_hour=30), clock)
    with ContractClient(app):
        yield lambda address=HOME: ContractClient(app, client=(address, 5))


def test_registrations(real_rules, clock):
    made = [register(real_rules(), f"user{number}") for number in range(29)]
    assert statuses(made) == [201] * 29
    assert real_rules().post("/api/auth/register", json={}).status_code == 422
    assert register(real_rules(), "user1").status_code == 409  # a try counts too
    assert refused(register(real_rules(), "late"), 60)
    assert register(real_rules(SCHOOL), "omer").status_code == 201
    assert right(real_rules(), "user1").status_code == 200
    clock.time += 60 * MINUTE - timedelta(seconds=1)
    assert refused(register(real_rules(), "late"), 1)
    clock.time += timedelta(seconds=1)
    assert register(real_rules(), "late").status_code == 201


# League codes


def test_unknown_league_codes(client, make_client, clock):
    omer = make_client("omer")
    league = create(omer)
    assert statuses(join(client, "ABCD2345") for _ in range(19)) == [404] * 19
    assert join(client, league["invite_code"]).status_code == 200  # is not counted
    assert client.post("/api/leagues/join", json={}).status_code == 422
    assert join(client, "ABCD2345").status_code == 404
    assert refused(join(client, "ABCD2345"), 60)
    assert refused(join(client, league["invite_code"]), 60)
    assert join(omer, "ABCD2345").status_code == 404
    assert client.get("/api/leagues").status_code == 200
    clock.time += 60 * MINUTE - timedelta(seconds=1)
    assert refused(join(client, league["invite_code"]), 1)
    clock.time += timedelta(seconds=1)
    assert join(client, league["invite_code"]).status_code == 200


def test_right_codes_are_not_counted(client, make_client):
    league = create(make_client("omer"))
    assert statuses(join(client, league["invite_code"]) for _ in range(25)) == [200] * 25


def test_codes_at_the_same_moment(client):
    with ThreadPoolExecutor(30) as pool:
        answers = list(pool.map(lambda _: join(client, "ABCD2345"), range(30)))
    assert sorted(statuses(answers)) == [404] * 20 + [429] * 10


# The visitor's address


def test_the_header_is_ignored_unless_a_setting_says_so(client, visit):
    for number in range(10):
        login(visit(headers={"X-Forwarded-For": f"203.0.113.{number}"}))
    assert refused(login(visit(headers={"X-Forwarded-For": SCHOOL})), 15)


def test_behind_our_web_server(settings, clock):
    app = create_app(replace(settings, trust_forwarded_for=True), clock)

    def visitor(forwarded):
        return ContractClient(app, client=(HOME, 5), headers={"X-Forwarded-For": forwarded})

    with ContractClient(app):
        for number in range(10):  # what a visitor sent themselves comes before the last one
            assert login(visitor(f"203.0.113.{number}, {SCHOOL}")).status_code == 401
        assert refused(login(visitor(SCHOOL)), 15)
        assert login(visitor("203.0.113.1")).status_code == 401


@pytest.mark.parametrize(
    ("connection", "headers", "trusted", "untrusted"),
    [
        (HOME, [], HOME, HOME),
        (HOME, [SCHOOL], SCHOOL, HOME),
        (HOME, ["203.0.113.9", SCHOOL], SCHOOL, HOME),
        (HOME, ["nonsense"], HOME, HOME),
        (HOME, [""], HOME, HOME),
        (HOME, ["2001:db8:1:2:3:4:5:6"], "2001:db8:1:2::", HOME),
        ("2001:db8:1:2:ffff::1", [], "2001:db8:1:2::", "2001:db8:1:2::"),
        ("2001:db8:1:3::1", [], "2001:db8:1:3::", "2001:db8:1:3::"),
        ("::ffff:192.0.2.1", [], HOME, HOME),  # IPv4 on an IPv6 socket
        ("testclient", [], "testclient", "testclient"),
        (None, [], "", ""),
    ],
)
def test_address(app, settings, connection, headers, trusted, untrusted):
    scope = {
        "type": "http",
        "app": app,
        "client": connection and (connection, 5),
        "headers": [(b"x-forwarded-for", header.encode()) for header in headers],
    }
    assert visitor_address(Request(scope)) == untrusted
    app.state.settings = replace(settings, trust_forwarded_for=True)
    assert visitor_address(Request(scope)) == trusted


def test_nothing_personal_is_kept_or_logged(app, client, visit, caplog):
    caplog.set_level(logging.DEBUG)
    for _ in range(11):
        login(visit())
    kept = repr(app.state.attempts._tries)
    for secret in ("dana", HOME):
        assert secret not in kept
        assert secret not in caplog.text


# Memory


def count(attempts, name, tries=1):
    for _ in range(tries):
        with attempts.attempt((LOGIN, name)) as attempt:
            attempt.counts = True


def test_made_up_names_do_not_fill_the_memory_or_free_anyone(clock):
    attempts = Attempts(clock, most_keys=100)
    count(attempts, "limited", 10)
    count(attempts, "almost", 9)
    for number in range(1000):
        clock.time += timedelta(milliseconds=1)
        count(attempts, f"made up {number}")
        assert len(attempts._tries[LOGIN]) <= 100
    with pytest.raises(auth.ApiError):
        count(attempts, "limited")
    count(attempts, "almost")
    with pytest.raises(auth.ApiError):
        count(attempts, "almost")


def test_old_tries_are_forgotten(clock):
    attempts = Attempts(clock)
    for number in range(50):
        count(attempts, f"name {number}")
    clock.time += LOGIN.window
    with attempts.attempt((LOGIN, "right")):
        assert len(attempts._tries[LOGIN]) == 1
    assert attempts._tries[LOGIN] == {}


# Many passwords at once


class SlowHasher(FastHasher):
    def __init__(self):
        super().__init__()
        self.go_on = threading.Event()
        self.busy = self.most = 0
        self.lock = threading.Lock()

    def verify(self, password_hash, password):
        with self.lock:
            self.busy += 1
            self.most = max(self.most, self.busy)
        assert self.go_on.wait(20)
        with self.lock:
            self.busy -= 1
        return super().verify(password_hash, password)


def wait_until(condition):
    end = time.monotonic() + 10
    while not condition():
        assert time.monotonic() < end
        time.sleep(0.01)


def test_many_logins_at_once(app, client, visit, monkeypatch):
    slow, line = SlowHasher(), WaitingLine(at_once=2, waiting=5, seconds=30)
    monkeypatch.setattr(auth, "hasher", slow)
    monkeypatch.setattr(auth, "hashing", line)
    pool_of_connections = app.state.engine.pool
    with ThreadPoolExecutor(20) as pool:
        answers = [pool.submit(login, visit(), f"user{number}") for number in range(20)]
        try:
            # 7 fit, and the others hear at once that it's too busy.
            wait_until(lambda: sum(answer.done() for answer in answers) == 13 and slow.busy == 2)
            wait_until(lambda: pool_of_connections.checkedout() == 0)
            assert client.get("/api/leagues").status_code == 200
            assert create(client)["name"] == "Friends"  # nobody holds the write lock
        finally:
            slow.go_on.set()
        results = [answer.result() for answer in answers]
    assert sorted(statuses(results)) == [401] * 7 + [503] * 13
    assert slow.most == 2
    assert (line.free, list(line._line)) == (2, [])
    # A 503 was no guess, so it isn't counted for the address.
    assert sum(len(tries) for tries in app.state.attempts._tries[auth.LOGIN_ADDRESS].values()) == 7


def test_waiting_ends(client, visit, monkeypatch):
    slow = SlowHasher()
    monkeypatch.setattr(auth, "hasher", slow)
    monkeypatch.setattr(auth, "hashing", WaitingLine(at_once=1, waiting=5, seconds=0.1))
    with ThreadPoolExecutor() as pool:
        first = pool.submit(login, visit())
        try:
            wait_until(lambda: slow.busy == 1)
            assert login(visit()).status_code == 503
            assert change(client, PASSWORD).status_code == 503
            assert register(visit(), "omer").status_code == 503
        finally:
            slow.go_on.set()
        assert first.result().status_code == 401
    assert right(visit()).status_code == 200


def test_the_first_is_served_first():

    async def everybody():
        line, served = WaitingLine(at_once=1, waiting=9, seconds=10), []
        await asyncio.gather(*(line.run(lambda n=n: served.append(n)) for n in range(10)))
        return served

    assert asyncio.run(everybody()) == list(range(10))
