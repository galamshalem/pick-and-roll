"""Keeps games up to date in the background, in its own thread."""

import logging
import threading
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.clock import Clock, eastern_date
from app.espn import EspnClient, import_games
from app.models import Game

logger = logging.getLogger(__name__)

NEARBY = timedelta(days=7)
NEARBY_EVERY = timedelta(hours=6)


class Refresher:
    """Today's games every `seconds`, and the weeks around today every few hours."""

    def __init__(
        self,
        session_factory: sessionmaker[Session],
        client: EspnClient,
        clock: Clock,
        seconds: float,
    ) -> None:
        self._session_factory = session_factory
        self._client = client
        self._clock = clock
        self._seconds = seconds
        self._nearby_done_at: datetime | None = None
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._run, name="espn-refresh", daemon=True)

    def start(self) -> None:
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        self._thread.join(timeout=2)

    def _run(self) -> None:
        while not self._stop.is_set():
            self.refresh()
            self._stop.wait(self._seconds)

    def refresh(self) -> None:
        """One round. Failures are logged, and tried again in the next round."""
        now = self._clock.now()
        if self._nearby_done_at is None or now - self._nearby_done_at >= NEARBY_EVERY:
            # Whole months take one request each, and also catch up after the app was off.
            days = (eastern_date(now) + offset for offset in (-NEARBY, timedelta(), NEARBY))
            months = sorted({f"{day:%Y%m}" for day in days})
            if all([self._import(month) for month in months]):
                self._nearby_done_at = now
            return
        for day in self._current_days(now):
            self._import(day)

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

    def _import(self, dates: str) -> bool:
        if self._stop.is_set():
            return False
        try:
            with self._session_factory() as db:
                import_games(db, self._client, dates)
        except Exception as error:  # the refresh must survive anything
            logger.warning("Refreshing %s failed: %s", dates, error)
            return False
        return True
