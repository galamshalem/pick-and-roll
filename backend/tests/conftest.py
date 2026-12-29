"""Every test gets its own database file, a clock it controls, and no network."""

import itertools
import json
import os
from collections.abc import Callable, Generator
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

# Importing app.main reads the settings; a developer's own must not leak into the tests.
for name in (
    "DATABASE_DIR",
    "DATABASE_PATH",
    "SAMPLE_DATA",
    "COOKIE_SECURE",
    "SESSION_DAYS",
    "REFRESH_SECONDS",
    "TRUST_FORWARDED_FOR",
    "TEST_REGISTRATIONS_PER_HOUR",
):
    os.environ.pop(name, None)
os.environ["REFRESH_ENABLED"] = "false"

import httpx2 as httpx  # noqa: E402
import pytest  # noqa: E402
from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy.orm import Session  # noqa: E402

from app.clock import eastern_date  # noqa: E402
from app.config import DATA_DIR, Settings  # noqa: E402
from app.main import create_app  # noqa: E402
from app.models import Forecast, Game  # noqa: E402
from tests.contract import check_response  # noqa: E402

NOW = datetime(2026, 12, 25, 15, 0, tzinfo=UTC)  # 10:00 in New York, on Christmas Day
NOW_TEXT = "2026-12-25T15:00:00Z"
PASSWORD = "only-a-test-password"


def account(username: str) -> dict[str, str]:
    """What to send to register this user."""
    return {"email": f"{username}@example.com", "username": username, "password": PASSWORD}


CASES_DIR = DATA_DIR / "sample" / "cases"
TEAMS_DIR = DATA_DIR / "sample" / "teams"


def read_case(name: str) -> dict[str, Any]:
    return json.loads((CASES_DIR / f"{name}.json").read_text())


def read_teams(name: str) -> dict[str, Any]:
    return json.loads((TEAMS_DIR / f"{name}.json").read_text())


class FakeClock:
    def __init__(self) -> None:
        self.time = NOW

    def now(self) -> datetime:
        return self.time


class ContractClient(TestClient):
    """Checks every answer against openapi.yaml, and for email addresses, in every test."""

    check_contract = True

    def request(self, *args: Any, **kwargs: Any) -> httpx.Response:
        response = super().request(*args, **kwargs)
        if self.check_contract:
            check_response(response)
        own_account = response.request.url.path.startswith("/api/auth/") and response.is_success
        assert own_account or "example.com" not in response.text, "An email address leaked"
        assert PASSWORD not in response.text
        return response


@pytest.fixture(autouse=True)
def no_network(monkeypatch: pytest.MonkeyPatch) -> None:
    def refuse(*_args: Any, **_kwargs: Any) -> None:
        raise AssertionError("A test tried to use the network")

    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", refuse)


@pytest.fixture
def clock() -> FakeClock:
    return FakeClock()


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    return Settings(
        database_path=tmp_path / "test.db",
        refresh_enabled=False,
        registrations_per_hour=1000,  # all from one address
        bot_report_path=tmp_path / "bot-report.json",
    )


@pytest.fixture
def app(settings: Settings, clock: FakeClock) -> Generator[FastAPI, None, None]:
    app = create_app(settings, clock)
    with TestClient(app):  # runs the startup and shutdown
        yield app


@pytest.fixture
def db(app: FastAPI) -> Generator[Session, None, None]:
    with app.state.session_factory() as session:
        yield session


@pytest.fixture
def anonymous(app: FastAPI) -> ContractClient:
    return ContractClient(app)


@pytest.fixture
def make_client(app: FastAPI) -> Callable[[str], ContractClient]:
    def make(username: str) -> ContractClient:
        client = ContractClient(app)
        assert client.post("/api/auth/register", json=account(username)).status_code == 201
        return client

    return make


@pytest.fixture
def client(make_client: Callable[[str], ContractClient]) -> ContractClient:
    return make_client("dana")


@pytest.fixture
def add_game(db: Session) -> Callable[..., Game]:
    """Save a game; by default one that tips off two hours from now."""
    numbers = itertools.count(1)

    def add(hours: float = 2, forecast: float | None = None, **fields: Any) -> Game:
        game_id = fields.pop("id", f"g{next(numbers):03}")
        tipoff_at = fields.pop("tipoff_at", NOW + timedelta(hours=hours))
        values = {
            "espn_id": game_id,
            "season": 2027,
            "counts_for_record": True,
            "date": eastern_date(tipoff_at),
            "status": "scheduled",
            "neutral_site": False,
            "home_team_id": "18",
            "away_team_id": "24",
            **fields,
        }
        game = Game(id=game_id, tipoff_at=tipoff_at, **values)
        db.add(game)
        if forecast is not None:
            db.flush()
            db.add(
                Forecast(
                    game_id=game_id,
                    home_win_probability=forecast,
                    reasons=["Home court"],
                    created_at=NOW,
                )
            )
        db.commit()
        return game

    return add


@pytest.fixture
def finish(db: Session) -> Callable[[Game, str], None]:
    """End a game, or correct its result."""

    def end(game: Game, winner: str) -> None:
        game.status, game.winner = "final", winner
        game.home_score, game.away_score = (110, 100) if winner == "home" else (100, 110)
        db.commit()

    return end
