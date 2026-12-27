"""Fetches a player's career on the first visit, and keeps it for 12 hours.

This is the only place where a visitor waits for ESPN, so everything has a limit: how many players
are fetched at once, how many wait in line, how many visitors wait, and for how long. Over a limit,
or when ESPN fails, the visitor gets the saved copy or none.
"""

import logging
import threading
from concurrent.futures import CancelledError, Future
from dataclasses import dataclass
from datetime import datetime, timedelta

from pydantic import ValidationError
from sqlalchemy.dialects.sqlite import insert
from sqlalchemy.orm import Session, sessionmaker

from app.clock import Clock
from app.espn import EspnClient
from app.espn.players import fetch_career
from app.espn.saving import holds_sample_data
from app.models import PlayerCareer
from app.schemas import Career
from app.threads import start_thread

logger = logging.getLogger(__name__)

KEEP = timedelta(hours=12)
RETRY_AFTER = timedelta(minutes=1)
PLAYERS_AT_ONCE = 2
MOST_FETCHES = 8  # running and in line
# Each waiting visitor holds one of the server's 40 threads, and the rest of the app needs them too.
MOST_VISITORS = 15
WAIT_SECONDS = 12


@dataclass(frozen=True)
class SavedCareer:
    career: Career
    fetched_at: datetime


def save_career(db: Session, player_id: str, career: Career, now: datetime) -> None:
    values = {"fetched_at": now, "career": career.model_dump(mode="json", by_alias=True)}
    statement = insert(PlayerCareer).values(player_id=player_id, **values)
    db.execute(statement.on_conflict_do_update(index_elements=["player_id"], set_=values))


def _saved(db: Session, player_id: str) -> SavedCareer | None:
    row = db.get(PlayerCareer, player_id)
    if row is None:
        return None
    try:
        return SavedCareer(Career.model_validate(row.career), row.fetched_at)
    except ValidationError:  # saved by another version of the app
        return None


class Careers:
    def __init__(
        self, session_factory: sessionmaker[Session], client: EspnClient, clock: Clock
    ) -> None:
        self._session_factory = session_factory
        self._client = client
        self._clock = clock
        self._turns = threading.BoundedSemaphore(PLAYERS_AT_ONCE)
        self._visitors = threading.BoundedSemaphore(MOST_VISITORS)
        self._lock = threading.Lock()  # for the three below; never held while waiting
        self._stopped = False
        self._fetches: dict[str, Future[SavedCareer | None]] = {}
        self._failed_at: dict[str, datetime] = {}

    def stop(self) -> None:
        """Send waiting visitors on their way, and save nothing from now on."""
        with self._lock:
            self._stopped = True
            fetches = list(self._fetches.values())
        for fetch in fetches:
            fetch.cancel()

    def get(self, player_id: str) -> SavedCareer | None:
        """Only for players on a roster. Call it without an open transaction: it may wait."""
        with self._session_factory() as db:
            saved = _saved(db, player_id)
            is_sample = holds_sample_data(db)
        if is_sample or self._is_fresh(saved):
            return saved
        return self._fetched(player_id) or saved

    def _is_fresh(self, saved: SavedCareer | None) -> bool:
        return saved is not None and self._clock.now() < saved.fetched_at + KEEP

    def _fetched(self, player_id: str) -> SavedCareer | None:
        if not self._visitors.acquire(blocking=False):
            return None
        try:
            fetch = self._start(player_id)
            return fetch.result(timeout=WAIT_SECONDS) if fetch else None
        except (TimeoutError, CancelledError):
            return None  # a late answer is still saved, for the next visit
        finally:
            self._visitors.release()

    def _start(self, player_id: str) -> Future[SavedCareer | None] | None:
        """The fetch of this player that is running or in line, or a new one if it may start."""
        with self._lock:
            if self._stopped:
                return None
            if player_id in self._fetches:
                return self._fetches[player_id]
            failed_at = self._failed_at.get(player_id)
            if failed_at is not None and self._clock.now() < failed_at + RETRY_AFTER:
                return None
            if len(self._fetches) >= MOST_FETCHES:
                return None
            fetch = start_thread("career", self._fetch, player_id)
            self._fetches[player_id] = fetch
            return fetch

    def _fetch(self, player_id: str) -> SavedCareer | None:
        try:
            with self._turns:
                if self._stopped:
                    return None
                with self._session_factory() as db:
                    saved = _saved(db, player_id)
                if self._is_fresh(saved):  # another visit fetched it just before
                    return saved
                career = fetch_career(self._client, player_id)  # no session is open meanwhile
            if self._stopped:
                return None
            now = self._clock.now()
            with self._session_factory() as db:
                save_career(db, player_id, career, now)
                db.commit()
        except Exception as error:  # whatever it was, the page still works without a career
            logger.warning("Fetching the career of player %s failed: %s", player_id, error)
            with self._lock:
                self._failed_at[player_id] = self._clock.now()
            return None
        else:
            with self._lock:
                self._failed_at.pop(player_id, None)
            return SavedCareer(career, now)
        finally:
            with self._lock:
                self._fetches.pop(player_id, None)
