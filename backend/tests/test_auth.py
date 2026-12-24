import logging
from datetime import timedelta

import pytest
from fastapi import FastAPI
from sqlalchemy import select

from app.config import Settings
from app.main import create_app
from app.models import LoginSession, User
from tests.conftest import PASSWORD, ContractClient

DANA = {"username": "dana", "password": PASSWORD}


def test_register_logs_in(anonymous):
    response = anonymous.post("/api/auth/register", json=DANA)
    assert response.status_code == 201
    assert response.json() == {"id": 1, "username": "dana"}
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


@pytest.mark.parametrize("username", ["dana", "DANA"])
def test_username_taken(client, anonymous, username):
    response = anonymous.post(
        "/api/auth/register", json={"username": username, "password": PASSWORD}
    )
    assert response.status_code == 409
    assert response.json()["code"] == "username_taken"


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"username": "dana"},
        {"username": "ab", "password": PASSWORD},
        {"username": "a" * 21, "password": PASSWORD},
        {"username": "dana\n", "password": PASSWORD},
        {"username": "da na", "password": PASSWORD},
        {"username": "dana", "password": "short-7"},
        {"username": "dana", "password": "x" * 129},
    ],
)
@pytest.mark.parametrize("path", ["/api/auth/register", "/api/auth/login"])
def test_invalid_credentials_format(anonymous, path, body):
    response = anonymous.post(path, json=body)
    assert response.status_code == 422
    assert "input" not in response.text  # never send the password back


def test_login(client, app: FastAPI):
    other_browser = ContractClient(app)
    response = other_browser.post("/api/auth/login", json={**DANA, "username": "Dana"})
    assert response.status_code == 200
    assert response.json()["username"] == "dana"
    assert other_browser.get("/api/auth/me").status_code == 200


def test_wrong_password_and_unknown_user_look_the_same(client, anonymous):
    wrong = anonymous.post("/api/auth/login", json={**DANA, "password": "wrong-password"})
    unknown = anonymous.post("/api/auth/login", json={**DANA, "username": "nobody"})
    assert wrong.status_code == unknown.status_code == 401
    assert wrong.json() == unknown.json()
    assert wrong.json()["code"] == "invalid_credentials"


def test_logout_ends_the_session_on_the_server(client, anonymous):
    token = client.cookies["pr_session"]
    assert client.post("/api/auth/logout").status_code == 204
    assert client.get("/api/auth/me").status_code == 401
    anonymous.cookies.set("pr_session", token)
    assert anonymous.get("/api/auth/me").status_code == 401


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
        ("GET", "/api/games"),
        ("GET", "/api/games/1"),
        ("POST", "/api/games/1/pick"),
        ("GET", "/api/me/picks"),
        ("GET", "/api/bot/report"),
        ("GET", "/api/teams"),
        ("GET", "/api/teams/18"),
        ("GET", "/api/teams/nope"),
    ],
)
def test_login_is_required(anonymous, method, path):
    body = {"side": "home"} if path.endswith("pick") else None
    response = anonymous.request(method, path, json=body)
    assert response.status_code == 401
    assert response.json()["code"] == "not_logged_in"
