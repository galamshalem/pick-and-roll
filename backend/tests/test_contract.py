"""The routes we have against ../openapi.yaml. Response bodies are checked in every other
test, by ContractClient."""

import pytest

from app.main import create_app
from tests.contract import CONTRACT, METHODS, resolve

IMPLEMENTED = {
    ("get", "/health"),
    ("post", "/auth/register"),
    ("post", "/auth/login"),
    ("post", "/auth/logout"),
    ("get", "/auth/me"),
    ("post", "/auth/password"),
    ("get", "/games"),
    ("get", "/games/{game_id}"),
    ("post", "/games/{game_id}/pick"),
    ("get", "/me/picks"),
    ("get", "/me/stats"),
    ("get", "/bot/report"),
    ("get", "/teams"),
    ("get", "/teams/{team_id}"),
    ("get", "/teams/{team_id}/games"),
    ("get", "/recap"),
    ("get", "/trades/news"),
    ("post", "/trades/news/close"),
    ("get", "/players"),
    ("get", "/leagues"),
    ("post", "/leagues"),
    ("post", "/leagues/join"),
    ("patch", "/leagues/{league_id}"),
    ("delete", "/leagues/{league_id}"),
    ("get", "/leagues/{league_id}/picture"),
    ("put", "/leagues/{league_id}/picture"),
    ("delete", "/leagues/{league_id}/picture"),
    ("post", "/leagues/{league_id}/leave"),
    ("get", "/leagues/{league_id}/standings"),
    ("get", "/leagues/{league_id}/games/{game_id}/picks"),
    ("get", "/players/{player_id}"),
}

OURS = create_app().openapi()


def test_routes():
    routes = {
        (method, path.removeprefix("/api"))
        for path, item in OURS["paths"].items()
        for method in item
    }
    assert all(path.startswith("/api/") for path in OURS["paths"])
    assert routes == IMPLEMENTED


@pytest.mark.parametrize(("method", "path"), sorted(IMPLEMENTED))
def test_operation(method, path):
    contract_path = CONTRACT["paths"][path]
    contract = contract_path[method]
    ours = OURS["paths"][f"/api{path}"][method]
    assert {method} <= METHODS
    # FastAPI documents 422 on every route with a parameter, even where it can't happen.
    assert set(ours["responses"]) - {"422"} == set(contract["responses"]) - {"422"}

    def parameters(items):
        rules = ("minimum", "maximum", "default")
        return {
            (item["name"], item["in"]): {
                rule: item["schema"][rule] for rule in rules if rule in item["schema"]
            }
            for item in map(resolve, items)
            if item["in"] != "cookie"
        }

    expected = [*contract_path.get("parameters", []), *contract.get("parameters", [])]
    assert parameters(ours.get("parameters", [])) == parameters(expected)
    assert ("requestBody" in ours) == ("requestBody" in contract)


def test_email_rules():
    contract = CONTRACT["components"]["schemas"]["Email"]
    for name in ("Credentials", "Registration"):
        ours = OURS["components"]["schemas"][name]["properties"]["email"]
        for rule in ("type", "pattern", "maxLength"):
            assert ours[rule] == contract[rule]


def test_health(anonymous):
    assert anonymous.get("/api/health").json() == {"status": "ok", "sample_data": False}


def test_other_errors_have_the_same_shape(anonymous):
    anonymous.check_contract = False
    missing = anonymous.get("/api/nope")
    assert (missing.status_code, missing.json()["code"]) == (404, "not_found")
    wrong_method = anonymous.delete("/api/games")
    assert (wrong_method.status_code, wrong_method.json()["code"]) == (405, "method_not_allowed")


def test_crash_reveals_nothing(app, monkeypatch):
    from fastapi.testclient import TestClient

    monkeypatch.setattr("app.main.Health", lambda **_: 1 / 0)
    response = TestClient(app, raise_server_exceptions=False).get("/api/health")
    assert response.status_code == 500
    assert response.json() == {
        "code": "internal_error",
        "message": "Something went wrong on our side.",
    }
