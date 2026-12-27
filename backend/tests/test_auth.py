import logging
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta

import pytest
from fastapi import FastAPI
from sqlalchemy import func, select, text
from sqlalchemy.exc import IntegrityError

from app.auth import hasher
from app.config import Settings
from app.main import create_app
from app.models import LoginSession, User
from tests.conftest import NOW, NOW_TEXT, PASSWORD, ContractClient, account

DANA = account("dana")
DANA_READ = {
    "id": 1, "username": "dana", "email": "dana@example.com", "created_at": NOW_TEXT,
}  # fmt: skip
LOGIN = {"email": DANA["email"], "password": PASSWORD}


NEW_PASSWORD = "another-test-password"
CHANGE = {"current_password": PASSWORD, "new_password": NEW_PASSWORD}


def test_register_logs_in(anonymous):
    response = anonymous.post("/api/auth/register", json=DANA)
    assert response.status_code == 201
    assert response.json() == DANA_READ
    assert anonymous.get("/api/auth/me").json() == response.json()


def test_cookie_is_protected(anonymous):
    cookie = anonymous.post("/api/auth/register", json=DANA).headers["set-cookie"]
    assert cookie.startswith("pr_session=")
    assert "HttpOnly" in cookie
    assert "SameSite=lax" in cookie
    assert "Secure" not in cookie


def test_cookie_can_be_https_only(tmp_path):
    settings = Settings(database_path=tmp_path / "s.db", refresh_enabled=False, cookie_secure=True)
    with ContractClient(create_app(settings)) as client:
        assert "Secure" in client.post("/api/auth/register", json=DANA).headers["set-cookie"]


def test_secrets_are_not_stored_or_logged(anonymous, db, caplog):
    caplog.set_level(logging.DEBUG)
    anonymous.post("/api/auth/register", json=DANA)
    token = anonymous.cookies["pr_session"]
    assert db.scalar(select(User.password_hash)).startswith("$argon2id$")
    assert db.scalar(select(LoginSession.token_hash)) != token
    assert PASSWORD not in caplog.text
    assert token not in caplog.text


@pytest.mark.parametrize(
    ("changes", "code"),
    [
        ({"email": "other@example.com"}, "username_taken"),
        ({"email": "other@example.com", "username": "DANA"}, "username_taken"),
        ({"username": "other"}, "email_taken"),
        ({"username": "other", "email": " DANA@Example.COM\n"}, "email_taken"),
        ({}, "email_taken"),
    ],
)
def test_taken(client, anonymous, changes, code):
    response = anonymous.post("/api/auth/register", json={**DANA, **changes})
    assert (response.status_code, response.json()["code"]) == (409, code)


@pytest.mark.parametrize(
    ("same", "code"), [("email", "email_taken"), ("username", "username_taken")]
)
def test_registering_together(app, db, same, code):
    bodies = [{**account(f"user{number}"), same: DANA[same]} for number in range(6)]
    with ThreadPoolExecutor(6) as pool:
        answers = list(
            pool.map(lambda body: ContractClient(app).post("/api/auth/register", json=body), bodies)
        )
    assert sorted(answer.status_code for answer in answers) == [201] + [409] * 5
    assert {answer.json()["code"] for answer in answers if answer.status_code == 409} == {code}
    assert db.scalar(select(func.count(User.id))) == 1


def test_the_database_ignores_case_too(client, db):
    db.add(User(username="other", email="DANA@EXAMPLE.COM", password_hash="x", created_at=NOW))
    with pytest.raises(IntegrityError):
        db.commit()


@pytest.mark.parametrize(
    "changes",
    [
        {"password": None},
        {"password": "short-7"},
        {"password": "x" * 129},
        {"email": None},
        {"email": 5},
        {"email": ""},
        {"email": "dana"},
        {"email": "dana@example"},
        {"email": "dana@.example.com"},
        {"email": "dana@example..com"},
        {"email": "dana@example.com."},
        {"email": "da na@example.com"},
        {"email": "dana@home@example.com"},
        {"email": "a" * 243 + "@example.com"},  # 255 characters
    ],
)
@pytest.mark.parametrize("path", ["/api/auth/register", "/api/auth/login"])
def test_invalid_email_or_password(anonymous, path, changes):
    response = anonymous.post(path, json={**DANA, **changes})
    assert response.status_code == 422
    assert "input" not in response.text  # never send the password or address back
    assert "dana" not in response.text


@pytest.mark.parametrize("username", [None, "ab", "a" * 21, "dana\n", "da na", "dana@example.com"])
def test_invalid_username(anonymous, username):
    response = anonymous.post("/api/auth/register", json={**DANA, "username": username})
    assert response.status_code == 422


@pytest.mark.parametrize("path", ["/api/auth/register", "/api/auth/login"])
def test_email_and_password_are_required(anonymous, path):
    assert anonymous.post(path, json={"username": "dana"}).status_code == 422
    # Broken JSON must not come back either.
    broken = anonymous.post(path, content='{"email": "dana@example.com", ')
    assert broken.status_code == 422


def test_longest_email(anonymous):
    email = "a" * 242 + "@example.com"
    response = anonymous.post("/api/auth/register", json={**DANA, "email": f"  {email} "})
    assert (response.status_code, response.json()["email"]) == (201, email)


@pytest.mark.parametrize("email", ["dana@example.com", "  Dana@EXAMPLE.com "])
def test_login(client, app: FastAPI, email):
    other_browser = ContractClient(app)
    response = other_browser.post("/api/auth/login", json={**LOGIN, "email": email})
    assert response.status_code == 200
    assert response.json() == DANA_READ
    assert other_browser.get("/api/auth/me").status_code == 200


def test_case_is_ignored_outside_english_too(anonymous):
    anonymous.post("/api/auth/register", json={**DANA, "email": "ÉMILE@example.com"})
    login = {**LOGIN, "email": "émile@example.com"}
    assert anonymous.post("/api/auth/login", json=login).status_code == 200


def test_username_is_not_a_login(client, anonymous):
    body = {"username": "dana", "password": PASSWORD}
    assert anonymous.post("/api/auth/login", json=body).status_code == 422


def test_wrong_password_and_unknown_email_look_the_same(client, anonymous, monkeypatch):
    checked = []

    class CountingHasher:
        def verify(self, password_hash, password):
            checked.append(password_hash)
            return hasher.verify(password_hash, password)

    monkeypatch.setattr("app.auth.hasher", CountingHasher())
    wrong = anonymous.post("/api/auth/login", json={**LOGIN, "password": "wrong-password"})
    unknown = anonymous.post("/api/auth/login", json={**LOGIN, "email": "nobody@example.com"})
    assert wrong.status_code == unknown.status_code == 401
    assert wrong.json() == unknown.json()
    assert wrong.json() == {"code": "invalid_credentials", "message": "Wrong email or password."}
    # The slow part, checking a hash with the same settings, happens in both cases.
    assert len(set(checked)) == 2
    assert len({password_hash.rsplit("$", 2)[0] for password_hash in checked}) == 1


def test_email_is_in_no_other_answer(app, make_client, add_game, finish):
    dana, omer = make_client("dana"), make_client("omer")
    add_game(id="1", forecast=0.5)
    answers = [client.post("/api/games/1/pick", json={"side": "home"}) for client in (dana, omer)]
    finish(add_game(id="2"), "home")
    paths = ["/health", "/games", "/games/1", "/games/nope", "/me/picks", "/teams", "/teams/18"]
    for client in (dana, omer):
        answers += [client.get(f"/api{path}") for path in [*paths, "/bot/report"]]
    answers.append(dana.post("/api/auth/login", json={**LOGIN, "password": "wrong-password"}))
    answers.append(dana.post("/api/auth/register", json=DANA))
    for answer in answers:
        assert "example.com" not in answer.text
    assert omer.get("/api/auth/me").json()["email"] == "omer@example.com"
    assert "dana@" not in omer.get("/api/auth/me").text


def test_email_is_not_logged(app, db, caplog):
    caplog.set_level(logging.DEBUG)
    client = ContractClient(app, raise_server_exceptions=False)
    client.check_contract = False
    client.post("/api/auth/register", json=DANA)
    client.post("/api/auth/register", json=DANA)
    client.post("/api/auth/login", json={**LOGIN, "password": "wrong-password"})
    client.post("/api/auth/login", json={**LOGIN, "password": ""})
    # A failing database: SQLAlchemy puts a query's values in its errors unless told not to.
    db.execute(text("DROP TABLE users"))
    db.commit()
    for path in ("register", "login"):
        assert client.post(f"/api/auth/{path}", json=DANA).status_code == 500
    assert "no such table: users" in caplog.text
    assert "dana" not in caplog.text


def test_logout_ends_the_session_on_the_server(client, anonymous):
    token = client.cookies["pr_session"]
    assert client.post("/api/auth/logout").status_code == 204
    assert client.get("/api/auth/me").status_code == 401
    anonymous.cookies.set("pr_session", token)
    assert anonymous.get("/api/auth/me").status_code == 401


def accounts(db):
    """Everything saved about users and their sessions."""
    db.rollback()
    return [
        sorted(tuple(row) for row in db.execute(select(*model.__table__.columns)))
        for model in (User, LoginSession)
    ]


def test_change_password(client, app, db, make_client):
    other_browser, omer = ContractClient(app), make_client("omer")
    assert other_browser.post("/api/auth/login", json=LOGIN).status_code == 200
    token = client.cookies["pr_session"]

    response = client.post("/api/auth/password", json=CHANGE)
    assert response.status_code == 204
    assert "set-cookie" not in response.headers
    assert client.cookies["pr_session"] == token
    assert client.get("/api/auth/me").json() == DANA_READ
    assert other_browser.get("/api/auth/me").status_code == 401
    assert omer.get("/api/auth/me").status_code == 200

    assert other_browser.post("/api/auth/login", json=LOGIN).status_code == 401
    login = {**LOGIN, "password": NEW_PASSWORD}
    assert other_browser.post("/api/auth/login", json=login).status_code == 200
    # Another user with the same old password keeps it.
    login = {"email": "omer@example.com", "password": PASSWORD}
    assert other_browser.post("/api/auth/login", json=login).status_code == 200
    for password_hash in db.scalars(select(User.password_hash)):
        assert password_hash.startswith("$argon2id$")


def test_wrong_current_password_changes_nothing(client, app, db):
    ContractClient(app).post("/api/auth/login", json=LOGIN)
    before = accounts(db)
    response = client.post("/api/auth/password", json={**CHANGE, "current_password": "x"})
    assert response.status_code == 400
    assert response.json() == {
        "code": "wrong_password",
        "message": "Your current password is wrong.",
    }
    assert accounts(db) == before


@pytest.mark.parametrize(
    "changes",
    [
        {"current_password": ""},
        {"current_password": None},
        {"current_password": NEW_PASSWORD * 7},
        {"new_password": "short-7"},
        {"new_password": NEW_PASSWORD * 7},
        {"new_password": [NEW_PASSWORD]},
        {"new_password": None},
    ],
)
def test_invalid_password_change(client, db, changes):
    before = accounts(db)
    response = client.post("/api/auth/password", json={**CHANGE, **changes})
    assert response.status_code == 422
    for text_ in (PASSWORD, NEW_PASSWORD, "short-7", "input"):
        assert text_ not in response.text
    assert accounts(db) == before


def test_failure_halfway_changes_nothing_and_logs_no_password(client, app, db, caplog):
    caplog.set_level(logging.DEBUG)
    ContractClient(app).post("/api/auth/login", json=LOGIN)
    before = accounts(db)
    # Ending the other sessions fails, after the new password was written.
    stop = (
        "CREATE TRIGGER stop BEFORE DELETE ON login_sessions BEGIN SELECT RAISE(ABORT, 'no'); END"
    )
    db.execute(text(stop))
    db.commit()
    browser = ContractClient(app, raise_server_exceptions=False, cookies=client.cookies)
    browser.check_contract = False
    assert browser.post("/api/auth/password", json=CHANGE).status_code == 500
    assert accounts(db) == before
    assert "IntegrityError" in caplog.text
    for secret in (PASSWORD, NEW_PASSWORD, "$argon2id$", client.cookies["pr_session"]):
        assert secret not in caplog.text


def test_two_changes_together(client, app):
    """Only one can win: the other checked a password that is no longer the current one."""
    browsers = [ContractClient(app) for _ in range(4)]
    for browser in browsers:
        browser.post("/api/auth/login", json=LOGIN)

    def change(number):
        body = {**CHANGE, "new_password": f"{NEW_PASSWORD}-{number}"}
        return browsers[number].post("/api/auth/password", json=body).status_code

    with ThreadPoolExecutor(4) as pool:
        codes = list(pool.map(change, range(4)))
    assert codes.count(204) == 1
    assert set(codes) <= {204, 400, 401}
    winner = codes.index(204)
    alive = [browser.get("/api/auth/me").status_code == 200 for browser in browsers]
    assert alive == [number == winner for number in range(4)]
    login = {**LOGIN, "password": f"{NEW_PASSWORD}-{winner}"}
    assert client.post("/api/auth/login", json=login).status_code == 200


def test_login_during_a_password_change(client, app, monkeypatch):
    """The old password was still right when it was checked, but not when the session starts."""

    class SlowHasher:
        def verify(self, password_hash, password):
            monkeypatch.setattr("app.auth.hasher", hasher)
            result = hasher.verify(password_hash, password)
            assert client.post("/api/auth/password", json=CHANGE).status_code == 204
            return result

    monkeypatch.setattr("app.auth.hasher", SlowHasher())
    late = ContractClient(app)
    response = late.post("/api/auth/login", json=LOGIN)
    assert (response.status_code, response.json()["code"]) == (401, "invalid_credentials")
    assert "pr_session" not in late.cookies


def test_session_expires(client, clock):
    clock.time += timedelta(days=29)
    assert client.get("/api/auth/me").status_code == 200
    clock.time += timedelta(days=1)
    assert client.get("/api/auth/me").status_code == 401


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("POST", "/api/auth/logout"),
        ("GET", "/api/auth/me"),
        ("POST", "/api/auth/password"),
        ("GET", "/api/games"),
        ("GET", "/api/games/1"),
        ("POST", "/api/games/1/pick"),
        ("GET", "/api/me/picks"),
        ("GET", "/api/me/stats"),
        ("GET", "/api/bot/report"),
        ("GET", "/api/teams"),
        ("GET", "/api/teams/18"),
        ("GET", "/api/teams/nope"),
        ("GET", "/api/players"),
        ("GET", "/api/leagues"),
        ("POST", "/api/leagues"),
        ("POST", "/api/leagues/join"),
        ("PATCH", "/api/leagues/1"),
        ("DELETE", "/api/leagues/1"),
        ("GET", "/api/leagues/1/picture"),
        ("PUT", "/api/leagues/1/picture"),
        ("DELETE", "/api/leagues/1/picture"),
        ("POST", "/api/leagues/1/leave"),
        ("GET", "/api/leagues/1/standings"),
        ("GET", "/api/leagues/1/games/1/picks"),
        ("GET", "/api/players/1966"),
    ],
)
def test_login_is_required(anonymous, method, path):
    bodies = {
        "/api/games/1/pick": {"side": "home"},
        "/api/auth/password": CHANGE,
        "/api/leagues/join": {"invite_code": "ABCD2345"},
        "/api/leagues/1": {"name": "Friends"},
    }
    if method == "POST":
        bodies["/api/leagues"] = {"name": "Friends"}
    body = bodies.get(path)
    response = anonymous.request(method, path, json=body)
    assert response.status_code == 401
    assert response.json()["code"] == "not_logged_in"
