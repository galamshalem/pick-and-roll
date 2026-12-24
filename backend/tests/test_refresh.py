import threading
import time
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.config import Settings
from app.espn import EspnError
from app.main import create_app
from app.models import Game
from app.refresh import Refresher
from tests.test_espn import event


class FakeEspn:
    def __init__(self):
        self.requests = []
        self.error = None
        self.events = []

    def fetch(self, dates):
        self.requests.append(dates)
        if self.error:
            raise self.error
        return {"events": self.events}


@pytest.fixture
def espn():
    return FakeEspn()


@pytest.fixture
def refresher(app, espn, clock):
    return Refresher(app.state.session_factory, espn, clock, seconds=0.01)


def take(espn):
    requests, espn.requests = espn.requests, []
    return requests


def test_schedule(refresher, espn, clock):
    refresher.refresh()
    assert take(espn) == ["202612", "202701"]  # the weeks around Dec 25
    refresher.refresh()
    assert take(espn) == ["20261225"]
    clock.time += timedelta(hours=6)
    refresher.refresh()
    assert take(espn) == ["202612", "202701"]


def test_games_that_end_after_midnight(refresher, espn, clock, add_game, finish):
    game = add_game(tipoff_at=datetime(2026, 12, 26, 3, 30, tzinfo=UTC), status="live")
    clock.time = datetime(2026, 12, 26, 5, 30, tzinfo=UTC)
    refresher.refresh()
    take(espn)
    refresher.refresh()
    assert take(espn) == ["20261225", "20261226"]
    finish(game, "home")
    refresher.refresh()
    assert take(espn) == ["20261226"]


@pytest.mark.parametrize("error", [EspnError("down"), RuntimeError("bug")])
def test_failures_are_survived_and_retried(refresher, espn, error, db):
    espn.error = error
    refresher.refresh()
    refresher.refresh()
    assert take(espn) == ["202612", "202701"] * 2
    espn.error, espn.events = None, [event()]
    refresher.refresh()
    assert db.scalar(select(Game.id)) == "401909097"


def test_thread_keeps_running_and_stops(refresher, espn):
    espn.error = RuntimeError("bug")
    refresher.start()
    deadline = time.monotonic() + 5
    while len(espn.requests) < 6 and time.monotonic() < deadline:
        time.sleep(0.01)
    refresher.stop()
    assert len(espn.requests) >= 6
    assert not refresher._thread.is_alive()


@pytest.fixture
def app_with_refresh(tmp_path, monkeypatch, clock):
    def make(fake, **settings):
        monkeypatch.setattr("app.main.EspnClient", lambda: fake)
        return create_app(Settings(database_path=tmp_path / "app.db", **settings), clock)

    return make


def test_requests_do_not_wait_for_espn(app_with_refresh):
    asked, release = threading.Event(), threading.Event()

    class SlowEspn:
        def fetch(self, dates):
            asked.set()
            release.wait(10)
            return {"events": []}

    with TestClient(app_with_refresh(SlowEspn())) as client:
        assert asked.wait(5)
        started = time.monotonic()
        body = {"username": "dana", "password": "only-a-test-password"}
        assert client.post("/api/auth/register", json=body).status_code == 201
        assert client.get("/api/games").status_code == 200
        assert time.monotonic() - started < 5
        assert not release.is_set()
        release.set()


@pytest.mark.parametrize("settings", [{"refresh_enabled": False}, {"sample_data": True}])
def test_refresh_is_off(app_with_refresh, espn, settings):
    with TestClient(app_with_refresh(espn, **settings)) as client:
        assert client.get("/api/health").status_code == 200
        time.sleep(0.05)
    assert espn.requests == []
