"""Docker kills the app some time after asking it to stop (10 seconds in our compose.yaml), so it
must be gone before that, also while ESPN doesn't answer."""

import json
import re
import signal
import sqlite3
import subprocess
import sys
import threading
import time
import urllib.request
from concurrent.futures import CancelledError, ThreadPoolExecutor
from contextlib import closing, suppress
from http.cookies import SimpleCookie

import pytest

from app.clock import SystemClock
from app.config import DATA_DIR
from app.models import PlayerCareer
from app.refresh import Background, stop_all
from app.threads import start_thread
from tests.conftest import account
from tests.test_players import (  # noqa: F401
    DURANT,
    HARDEN,
    LEBRON,
    espn,
    on_roster,
    until,
    visit,
)
from tests.test_teams import load  # noqa: F401


def test_threads_give_a_result_or_an_error():
    assert start_thread("x", divmod, 7, 2).result(5) == (3, 1)
    with pytest.raises(ZeroDivisionError):
        start_thread("x", divmod, 7, 0).result(5)


def test_a_cancelled_thread_wakes_who_waits():
    release = threading.Event()
    future = start_thread("x", release.wait, 10)
    assert future.cancel()
    with pytest.raises(CancelledError):
        future.result(5)
    release.set()  # and a late result does no harm


def test_hanging_threads_share_the_time(app):
    release = threading.Event()

    class Hanging(Background):
        def refresh(self):
            release.wait(10)
            return 0

    threads = [Hanging(app.state.session_factory, SystemClock()) for _ in range(4)]
    for thread in threads:
        thread.start()
    started = time.monotonic()
    stop_all(threads, seconds=0.4)
    assert 0.3 < time.monotonic() - started < 1
    # All were asked to stop, not only the first.
    release.set()
    stop_all(threads, seconds=5)
    assert not any(thread._thread.is_alive() for thread in threads)


def test_visitors_of_player_pages_are_sent_on(app, client, espn, on_roster, db):  # noqa: F811
    players = [LEBRON, DURANT, HARDEN]  # the last one waits for its turn
    on_roster(*players)
    espn.gate.clear()
    with ThreadPoolExecutor(3) as pool:
        pages = [pool.submit(visit, client, player_id) for player_id in players]
        until(lambda: len(espn.requests) == 8 and len(app.state.careers._fetches) == 3)
        started = time.monotonic()
        app.state.careers.stop()
        assert [page.result()["career"] for page in pages] == [None] * 3
    assert time.monotonic() - started < 2
    espn.gate.set()
    until(lambda: not app.state.careers._fetches)
    db.rollback()
    assert db.query(PlayerCareer).count() == 0  # nothing is saved after the stop
    assert len(espn.requests) == 8
    assert visit(client)["career"] is None


# The app as Docker runs it, but with an ESPN that never answers.
HANGING_APP = """
import signal, sys, threading
import httpx2
import uvicorn.main
import app.main
from app.espn import EspnClient

def hang(request):
    # In one piece: print writes the words one by one, and other lines can get in between.
    sys.stdout.write(f"ASKED {request.url.path}\\n")
    threading.Event().wait()

app.main.EspnClient = lambda: EspnClient(httpx2.MockTransport(hang))
# uvicorn repeats the signal when it is done. The first process of a container ignores that and
# still has to end by itself, which is where threads can hold it up.
signal.signal(signal.SIGTERM, signal.SIG_IGN)
uvicorn.main.main(sys.argv[1:])
"""


def test_the_whole_app_stops_while_espn_does_not_answer(tmp_path):
    path = tmp_path / "app.db"
    dockerfile = (DATA_DIR.parent / "Dockerfile").read_text()
    grace = re.search(r'"--timeout-graceful-shutdown", "(\d+)"', dockerfile)[1]
    arguments = ["app.main:app", "--port", "0", "--timeout-graceful-shutdown", grace]
    process = subprocess.Popen(
        [sys.executable, "-c", HANGING_APP, *arguments],
        cwd=DATA_DIR.parent,
        env={"DATABASE_PATH": str(path), "PYTHONUNBUFFERED": "1"},
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )
    lines: list[str] = []
    reader = threading.Thread(target=lambda: lines.extend(process.stdout), daemon=True)
    reader.start()

    def output():
        return "".join(lines)

    def wait_for(pattern):
        deadline = time.monotonic() + 20
        while not (match := re.search(pattern, output())):
            assert time.monotonic() < deadline, output()
            time.sleep(0.05)
        return match

    try:
        base = wait_for(r"running on (http://\S+)")[1]
        wait_for("ASKED .*/scoreboard")  # both refresh threads hang now
        wait_for("ASKED .*/injuries")
        with closing(sqlite3.connect(path)) as connection:
            connection.execute(
                "INSERT INTO roster_players (id, team_id, name) VALUES ('1966', '20', 'LeBron')"
            )
            connection.commit()
        register = urllib.request.Request(
            f"{base}/api/auth/register",
            json.dumps(account("dana")).encode(),
            {"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(register, timeout=10) as response:
            cookie = SimpleCookie(response.headers["Set-Cookie"])["pr_session"].value

        def visitor():
            request = urllib.request.Request(
                f"{base}/api/players/1966", headers={"Cookie": f"pr_session={cookie}"}
            )
            with suppress(OSError):  # cut off, as expected
                urllib.request.urlopen(request, timeout=20).close()

        threading.Thread(target=visitor, daemon=True).start()
        wait_for("ASKED .*/athletes/1966")
        started = time.monotonic()
        process.send_signal(signal.SIGTERM)
        process.wait(timeout=20)
        seconds = time.monotonic() - started
    finally:
        process.kill()
        process.wait()
    reader.join(5)
    assert seconds < 8, output()
    assert "Application shutdown complete" in output()
    assert process.returncode == 0
