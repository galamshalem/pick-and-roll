"""Keeps our data up to date in the background.

Games and team pages each have their own thread, so slow roster imports never hold up live scores.
"""

import logging
import threading
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timedelta
from functools import partial

from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.clock import Clock, eastern_date
from app.espn.client import EspnClient
from app.espn.scoreboard import import_games
from app.espn.teams import (
    AVERAGES,
    INJURIES,
    import_averages,
    import_injuries,
    import_roster,
    roster_name,
)
from app.models import Game, ImportRun
from app.nba import TEAMS

logger = logging.getLogger(__name__)

NEARBY = timedelta(days=7)
NEARBY_EVERY = timedelta(hours=6)

INJURIES_EVERY = timedelta(minutes=15)
STATS_EVERY = timedelta(hours=6)  # averages and rosters
RETRY_FIRST = timedelta(minutes=1)
RETRY_MOST = timedelta(hours=1)


class Refresher:
    """A thread that calls `refresh` again and again."""

    name = "refresh"

    def __init__(
        self, session_factory: sessionmaker[Session], client: EspnClient, clock: Clock
    ) -> None:
        self._session_factory = session_factory
        self._client = client
        self._clock = clock
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._run, name=self.name, daemon=True)

    def start(self) -> None:
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        self._thread.join(timeout=2)

    def _run(self) -> None:
        while not self._stop.is_set():
            self._stop.wait(self.refresh())

    def refresh(self) -> float:
        """One round. Never raises. Returns how many seconds to wait before the next."""
        raise NotImplementedError

    def _import(self, what: str, job: Callable[[Session, EspnClient], int]) -> bool:
        if self._stop.is_set():
            return False
        try:
            with self._session_factory() as db:
                job(db, self._client)
        except Exception as error:  # the refresh must survive anything
            logger.warning("Refreshing %s failed: %s", what, error)
            return False
        return True


class GameRefresher(Refresher):
    """Today's games every `seconds`, and the weeks around today every few hours."""

    name = "refresh-games"

    def __init__(
        self,
        session_factory: sessionmaker[Session],
        client: EspnClient,
        clock: Clock,
        seconds: float,
    ) -> None:
        super().__init__(session_factory, client, clock)
        self._seconds = seconds
        self._nearby_done_at: datetime | None = None

    def refresh(self) -> float:
        now = self._clock.now()
        if self._nearby_done_at is None or now - self._nearby_done_at >= NEARBY_EVERY:
            # Whole months take one request each, and also catch up after the app was off.
            days = (eastern_date(now) + offset for offset in (-NEARBY, timedelta(), NEARBY))
            months = sorted({f"{day:%Y%m}" for day in days})
            if all([self._import_games(month) for month in months]):
                self._nearby_done_at = now
        else:
            for day in self._current_days(now):
                self._import_games(day)
        return self._seconds

    def _import_games(self, dates: str) -> bool:
        return self._import(dates, partial(import_games, dates=dates))

    def _current_days(self, now: datetime) -> list[str]:
        """Today, and yesterday while one of its games is still being played."""
        today = eastern_date(now)
        yesterday = today - timedelta(days=1)
        days = [f"{today:%Y%m%d}"]
        try:
            with self._session_factory() as db:
                unfinished = select(Game.id).where(
                    Game.date == yesterday, Game.status.in_(("scheduled", "live"))
                )
                if db.scalar(unfinished.limit(1)):
                    days.insert(0, f"{yesterday:%Y%m%d}")
        except Exception:
            logger.exception("Could not look for unfinished games")
        return days


@dataclass
class _Retry:
    """Jobs that wait together after a failure, twice as long each time."""

    longest: timedelta
    wait: timedelta = timedelta()
    not_before: datetime | None = None

    def failed(self, now: datetime) -> None:
        self.wait = min(max(self.wait * 2, RETRY_FIRST), self.longest)
        self.not_before = now + self.wait

    def succeeded(self) -> None:
        self.wait, self.not_before = timedelta(), None

    def may_run(self, now: datetime) -> bool:
        return self.not_before is None or now >= self.not_before


@dataclass(frozen=True)
class _Job:
    name: str
    every: timedelta
    retry: _Retry
    run: Callable[..., int]


class TeamRefresher(Refresher):
    """Injuries every 15 minutes, averages and rosters every 6 hours; one request at a time.

    The times of the last imports are read from the database, so restarting the app doesn't
    ask for everything again.
    """

    name = "refresh-teams"

    def __init__(
        self,
        session_factory: sessionmaker[Session],
        client: EspnClient,
        clock: Clock,
        pause_seconds: float = 2,
        idle_seconds: float = 30,
    ) -> None:
        super().__init__(session_factory, client, clock)
        self._pause_seconds = pause_seconds
        self._idle_seconds = idle_seconds
        # All rosters share one wait: when ESPN is down, one failure is enough to know.
        rosters = _Retry(RETRY_MOST)
        self._jobs = [
            _Job(INJURIES, INJURIES_EVERY, _Retry(INJURIES_EVERY), import_injuries),
            _Job(AVERAGES, STATS_EVERY, _Retry(RETRY_MOST), import_averages),
            *(
                _Job(
                    roster_name(team_id),
                    STATS_EVERY,
                    rosters,
                    partial(import_roster, team_id=team_id),
                )
                for team_id, _, _ in TEAMS
            ),
        ]

    def refresh(self) -> float:
        now = self._clock.now()
        job = self._next_job(now)
        if job is None:
            return self._idle_seconds
        if self._import(job.name, partial(job.run, now=now)):
            job.retry.succeeded()
        else:
            job.retry.failed(now)
            # Last in line, so one broken roster doesn't keep the others waiting.
            self._jobs.remove(job)
            self._jobs.append(job)
        return self._pause_seconds

    def _next_job(self, now: datetime) -> _Job | None:
        try:
            with self._session_factory() as db:
                done = {run.name: run.succeeded_at for run in db.scalars(select(ImportRun))}
        except Exception:
            logger.exception("Could not read the last import times")
            return None

        def is_due(job: _Job) -> bool:
            # A time in the future means the computer's clock was wrong: import again.
            last = done.get(job.name)
            return last is None or not timedelta() <= now - last < job.every

        # Injuries first, as the most urgent; the others in the order of the list.
        ready = [job for job in self._jobs if job.retry.may_run(now) and is_due(job)]
        return min(ready, key=lambda job: job.name != INJURIES, default=None)
