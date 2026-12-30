"""Keeps our data up to date in the background, and makes the bot's forecasts and the backups.

Each kind of work has its own thread, so none of them holds up live scores.
"""

import logging
import threading
import time
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from datetime import time as time_of_day
from functools import partial
from pathlib import Path
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.all_time import TRACKED, import_totals
from app.backup import is_due, make_backup
from app.bot.forecaster import NoForecasts, is_complete_until, make_forecasts
from app.bot.history import HISTORY_DIR
from app.clock import Clock, eastern_date
from app.espn.client import EspnClient, EspnError, UnusableAnswer
from app.espn.saving import TRANSACTIONS, roster_name
from app.espn.scoreboard import import_games, import_month, month_name
from app.espn.summaries import import_benched, import_details
from app.espn.teams import (
    AVERAGES,
    INJURIES,
    import_averages,
    import_injuries,
    import_roster,
)
from app.espn.transactions import import_transactions
from app.former_players import add_missing, import_status, to_check
from app.models import Game, GameDetails, ImportRun, PlayerTotals, RosterPlayer
from app.nba import TEAMS, later_months, season_months, season_of

logger = logging.getLogger(__name__)

type _Import = Callable[[Session, EspnClient], int]

NEARBY = timedelta(days=7)
NEARBY_EVERY = timedelta(hours=6)
HISTORY_EVERY = timedelta(days=7)  # also the later months of the season
MONTH_PAUSE_SECONDS = 2
RETRY_MONTH_MOST = timedelta(minutes=15)  # short, because the bot waits for a complete season

INJURIES_EVERY = timedelta(minutes=15)
# In the last hour before a tip-off, when teams say who plays and picks are still open.
GAME_SOON = timedelta(hours=1)
INJURIES_EVERY_BEFORE_GAME = timedelta(minutes=5)
AVERAGES_EVERY = timedelta(hours=6)
ROSTERS_EVERY = timedelta(hours=1)  # so that a trade shows soon
TRANSACTIONS_EVERY = timedelta(hours=1)
# A game takes about two and a half hours, and ESPN's report comes 10 minutes to 3 hours later.
REPORT_SOON = timedelta(hours=6)  # after the tip-off; until then we often look for it
REPORT_EVERY = timedelta(minutes=30)
REPORT_EVERY_LATER = timedelta(hours=3)
DETAILS_AGAIN = timedelta(hours=8)  # once more, for corrections
DETAILS_DONE = timedelta(hours=27)
RETRY_ONE_MOST = timedelta(days=1)  # for one game or player
# UTC, early morning in New York: the night's games are over, and ESPN's totals have them.
TOTALS_FROM = time_of_day(12, tzinfo=UTC)
FORMER_EVERY = timedelta(hours=1)  # who left a roster is known at once; this is for the others
RETRY_LATER_MONTH_MOST = timedelta(days=1)  # nobody waits for these
BACKUP_EVERY = timedelta(days=1)
RETRY_FIRST = timedelta(minutes=1)
STOP_SECONDS = 3
RETRY_MOST = timedelta(hours=1)


class Background:
    """A thread that calls `refresh` again and again."""

    name = "background"

    def __init__(self, session_factory: sessionmaker[Session], clock: Clock) -> None:
        self._session_factory = session_factory
        self._clock = clock
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._run, name=self.name, daemon=True)

    def start(self) -> None:
        self._thread.start()

    def ask_to_stop(self) -> None:
        self._stop.set()

    def wait_until_stopped(self, seconds: float) -> None:
        self._thread.join(timeout=seconds)

    def _run(self) -> None:
        while not self._stop.is_set():
            self._stop.wait(self.refresh())

    def refresh(self) -> float:
        """One round. Never raises. Returns how many seconds to wait before the next."""
        raise NotImplementedError


class Refresher(Background):
    """Background work that asks ESPN."""

    def __init__(
        self, session_factory: sessionmaker[Session], client: EspnClient, clock: Clock
    ) -> None:
        super().__init__(session_factory, clock)
        self._client = client

    def _import(self, what: str, job: _Import) -> bool:
        if self._stop.is_set():
            return False
        try:
            with self._session_factory() as db:
                job(db, self._client)
        except Exception as error:  # the refresh must survive anything
            logger.warning("Refreshing %s failed: %s", what, error)
            return False
        return True


def stop_all(threads: Sequence[Background], seconds: float = STOP_SECONDS) -> None:
    """Give them time to finish saving: `seconds` for all together, not for each. A thread that
    still waits for ESPN then has nothing to save, and ends with the program."""
    for thread in threads:
        thread.ask_to_stop()
    end = time.monotonic() + seconds
    for thread in threads:
        thread.wait_until_stopped(max(0, end - time.monotonic()))


@dataclass
class _Retry:
    """Jobs that wait together after a failure, twice as long each time."""

    longest: timedelta
    wait: timedelta = timedelta()
    failed_at: datetime | None = None

    def failed(self, now: datetime) -> None:
        self.wait = min(max(self.wait * 2, RETRY_FIRST), self.longest)
        self.failed_at = now

    def succeeded(self) -> None:
        self.wait, self.failed_at = timedelta(), None

    def may_run(self, now: datetime, every: timedelta | None = None) -> bool:
        """Never waits longer than `every`, how often the job runs when all is well."""
        wait = self.wait if every is None else min(self.wait, every)
        return self.failed_at is None or now >= self.failed_at + wait


class GameRefresher(Refresher):
    """Today's games every `seconds`. In between, one month at a time: the months around today
    every few hours, and this season's earlier ones every week, for corrected results. Then
    its later months, also every week, so that people see a team's whole schedule and can pick its
    games.

    The times of the month imports are read from the database, so restarting doesn't repeat them.
    """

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
        self._days_done_at: datetime | None = None
        self._retry = _Retry(RETRY_MONTH_MOST)
        self._later_retry = _Retry(RETRY_LATER_MONTH_MOST)  # must not hold up the others
        self._failures: dict[str, datetime] = {}

    def refresh(self) -> float:
        now = self._clock.now()
        last = self._days_done_at
        if last is None or not timedelta() <= now - last < timedelta(seconds=self._seconds):
            for day in self._current_days(now):
                self._import(day, partial(import_games, dates=day, clock=self._clock))
            self._days_done_at = now
        found = self._next_month(now)
        if found is not None:
            month, retry = found
            if self._import(month, partial(import_month, month=month, clock=self._clock)):
                retry.succeeded()
                self._failures.pop(month, None)
            else:
                retry.failed(now)
                self._failures[month] = now
            if self._next_month(now) is not None:
                return min(MONTH_PAUSE_SECONDS, self._seconds)
        return self._seconds

    def _next_month(self, now: datetime) -> tuple[str, _Retry] | None:
        """The month to ask for now, and the retry it belongs to."""
        if not self._retry.may_run(now):
            return None
        today = eastern_date(now)
        season = season_months(today)
        nearby = [f"{today + offset:%Y%m}" for offset in (timedelta(), -NEARBY, NEARBY)]
        try:
            with self._session_factory() as db:
                done = {run.name: run.succeeded_at for run in db.scalars(select(ImportRun))}
        except Exception:
            logger.exception("Could not read the last import times")
            return None

        def is_due(month: str) -> bool:
            last = done.get(month_name(month))
            if last is None:
                return True
            if month in season and not is_complete_until(month, last, today):
                return True
            every = NEARBY_EVERY if month in nearby else HISTORY_EVERY
            return not timedelta() <= now - last < every

        # Without repeats: this month first, then the others from new to old.
        months = dict.fromkeys([*nearby, *reversed(season)])
        later = [month for month in later_months(today) if month not in months]
        never = datetime.min.replace(tzinfo=UTC)
        for group, retry in ((months, self._retry), (later, self._later_retry)):
            due = [month for month in group if is_due(month)]
            if due and retry.may_run(now):
                # A month that failed goes behind the others.
                return min(due, key=lambda month: self._failures.get(month, never)), retry
        return None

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


@dataclass(frozen=True)
class _Job:
    name: str
    every: timedelta
    retry: _Retry
    run: Callable[..., int]
    is_roster: bool = False


class TeamRefresher(Refresher):
    """Injuries every 15 minutes, and every 5 in the hour before a game. Rosters every hour,
    then the list of transactions, and averages every 6 hours. One request at a time.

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
        # Each roster has its own wait after a failure, so a broken one doesn't hold up the others.
        # Once two different ones fail in a row, ESPN itself is down: then all of them share a wait.
        self._all_rosters = _Retry(RETRY_MOST)
        self._failed_rosters: set[str] = set()  # since the last one that worked
        self._jobs = [
            _Job(INJURIES, INJURIES_EVERY, _Retry(INJURIES_EVERY), import_injuries),
            _Job(AVERAGES, AVERAGES_EVERY, _Retry(RETRY_MOST), import_averages),
            *(
                _Job(
                    roster_name(team_id),
                    ROSTERS_EVERY,
                    _Retry(RETRY_MOST),
                    partial(import_roster, team_id=team_id),
                    is_roster=True,
                )
                for team_id, _, _ in TEAMS
            ),
            _Job(
                TRANSACTIONS,
                TRANSACTIONS_EVERY,
                _Retry(RETRY_MOST),
                import_transactions,
            ),
        ]

    def refresh(self) -> float:
        now = self._clock.now()
        job = self._next_job(now)
        if job is None:
            return self._idle_seconds
        if self._import(job.name, partial(job.run, now=now)):
            job.retry.succeeded()
            if job.is_roster:
                self._all_rosters.succeeded()
                self._failed_rosters.clear()
        else:
            job.retry.failed(now)
            if job.is_roster:
                self._failed_rosters.add(job.name)
                if len(self._failed_rosters) > 1:
                    self._all_rosters.failed(now)
            # Last in line, so that another roster is tried next.
            self._jobs.remove(job)
            self._jobs.append(job)
        return self._pause_seconds

    def _next_job(self, now: datetime) -> _Job | None:
        try:
            with self._session_factory() as db:
                done = {run.name: run.succeeded_at for run in db.scalars(select(ImportRun))}
                game_soon = select(Game.id).where(
                    Game.status == "scheduled",
                    Game.tipoff_at > now,
                    Game.tipoff_at <= now + GAME_SOON,
                )
                is_game_soon = db.scalar(game_soon.limit(1)) is not None
        except Exception:
            logger.exception("Could not read the last import times")
            return None

        def is_ready(job: _Job) -> bool:
            is_urgent = is_game_soon and job.name == INJURIES
            every = INJURIES_EVERY_BEFORE_GAME if is_urgent else job.every
            # A time in the future means the computer's clock was wrong: import again.
            last = done.get(job.name)
            is_due = last is None or not timedelta() <= now - last < every
            may_run = job.retry.may_run(now, every)
            if job.is_roster:
                may_run = may_run and self._all_rosters.may_run(now, every)
            return is_due and may_run

        # Injuries first, as the most urgent, then the averages and the 30 rosters. The transactions
        # go last, because they say something about the moves that the rosters show.
        order = {INJURIES: 0, AVERAGES: 1, TRANSACTIONS: 3}
        ready = [job for job in self._jobs if is_ready(job)]
        return min(ready, key=lambda job: order.get(job.name, 2), default=None)


class OneByOneRefresher(Refresher):
    """Reads one thing after another, with a pause after each. What is due is worked out from the
    database, so a restart doesn't repeat anything.

    Each has its own wait after a failure. Once ESPN gives no answer for two different ones in a row
    it is down, and then all of them wait.
    """

    what = "something"

    def __init__(
        self,
        session_factory: sessionmaker[Session],
        client: EspnClient,
        clock: Clock,
        pause_seconds: float = 10,
        idle_seconds: float = 30,
    ) -> None:
        super().__init__(session_factory, client, clock)
        self._pause_seconds = pause_seconds
        self._idle_seconds = idle_seconds
        self._retries: dict[str, _Retry] = {}
        self._all = _Retry(RETRY_MOST)
        self._no_answer: set[str] = set()  # since the last answer

    def _next(self, now: datetime) -> tuple[str, _Import] | None:
        """The id of the one to read now, and how."""
        raise NotImplementedError

    def _may_run(self, key: str, now: datetime) -> bool:
        return key not in self._retries or self._retries[key].may_run(now)

    def refresh(self) -> float:
        now = self._clock.now()
        if self._stop.is_set() or not self._all.may_run(now):
            return self._idle_seconds
        try:
            found = self._next(now)
        except Exception:
            logger.exception("Could not look for %s to read", self.what)
            return self._idle_seconds
        if found is None:
            return self._idle_seconds
        key, job = found
        try:
            with self._session_factory() as db:
                job(db, self._client)
        except Exception as error:  # the refresh must survive anything
            logger.warning("Reading %s %s failed: %s", self.what, key, error)
            self._retries.setdefault(key, _Retry(RETRY_ONE_MOST)).failed(now)
            if isinstance(error, EspnError) and not isinstance(error, UnusableAnswer):
                self._no_answer.add(key)
                if len(self._no_answer) > 1:
                    self._all.failed(now)
                return self._pause_seconds
        else:
            self._retries.pop(key, None)
        self._no_answer.clear()
        self._all.succeeded()
        return self._pause_seconds


class DetailsRefresher(OneByOneRefresher):
    """How each finished game of this season went, the newest first. A game is read when it is over,
    then until ESPN has written its report, and once more some hours later. An older game is read
    once. When nothing else is due, the games that were read before we kept who was on the bench are
    read again for that.
    """

    name = "refresh-details"
    what = "the details of game"

    def _next(self, now: datetime) -> tuple[str, _Import] | None:
        query = (
            select(
                Game.id,
                Game.espn_id,
                Game.tipoff_at,
                GameDetails.read_at,
                GameDetails.has_report,
                (GameDetails.home_score == Game.home_score)
                & (GameDetails.away_score == Game.away_score),
                GameDetails.benched.is_(None),
            )
            .outerjoin(GameDetails, GameDetails.game_id == Game.id)
            .where(Game.status == "final", Game.season == season_of(eastern_date(now)))
            .order_by(Game.tipoff_at.desc(), Game.id)
        )
        with self._session_factory() as db:
            games = db.execute(query).all()
        due = [
            (now - tipoff_at > DETAILS_DONE, read_at is not None, game_id, espn_id)
            for game_id, espn_id, tipoff_at, read_at, has_report, fits, _ in games
            if self._is_due(now, tipoff_at, read_at, has_report, fits)
            and self._may_run(game_id, now)
        ]
        # Last night's games before the older ones, and those we know nothing of before the others.
        first = min(due, key=lambda game: game[:2], default=None)
        if first is not None:
            _, _, game_id, espn_id = first
            return game_id, partial(import_details, game_id=game_id, espn_id=espn_id, now=now)
        for game_id, espn_id, *_, no_bench in games:
            if no_bench and self._may_run(game_id, now):
                return game_id, partial(import_benched, game_id=game_id, espn_id=espn_id)
        return None

    @staticmethod
    def _is_due(
        now: datetime,
        tipoff_at: datetime,
        read_at: datetime | None,
        has_report: bool | None,
        fits: bool | None,
    ) -> bool:
        # A time in the future means the computer's clock was wrong. A score that doesn't fit was
        # corrected since.
        if read_at is None or read_at > now or not fits:
            return True
        if has_report:
            return read_at < tipoff_at + DETAILS_AGAIN <= now
        if read_at >= tipoff_at + DETAILS_DONE:
            return False
        every = REPORT_EVERY if read_at < tipoff_at + REPORT_SOON else REPORT_EVERY_LATER
        return now >= read_at + every


class TotalsRefresher(OneByOneRefresher):
    """The career totals of the players in the all-time lists who are on a roster, once a day. When
    they are done, whether the players on no roster have retired, once a week."""

    name = "refresh-totals"
    what = "player"

    def __init__(self, *args: Any, **options: Any) -> None:
        super().__init__(*args, **options)
        self._looked_at: datetime | None = None

    def refresh(self) -> float:
        now = self._clock.now()
        last = self._looked_at
        if last is None or not timedelta() <= now - last < FORMER_EVERY:
            self._look_for_former(now)
        return super().refresh()

    def _look_for_former(self, now: datetime) -> None:
        """It asks ESPN nothing."""
        try:
            with self._session_factory() as db:
                if add_missing(db, now):
                    self._looked_at = now
                db.commit()
        except Exception:
            logger.exception("Could not look for players without a team")

    def _next(self, now: datetime) -> tuple[str, _Import] | None:
        latest = datetime.combine(now.date(), TOTALS_FROM)
        if latest > now:
            latest -= timedelta(days=1)
        query = (
            select(RosterPlayer.id, PlayerTotals.read_at)
            .outerjoin(PlayerTotals, PlayerTotals.player_id == RosterPlayer.id)
            .where(RosterPlayer.id.in_(TRACKED))
            .order_by(PlayerTotals.read_at, RosterPlayer.id)
        )
        with self._session_factory() as db:
            players = db.execute(query).all()
            former = to_check(db, now)
        for player_id, read_at in players:
            # A time in the future means the computer's clock was wrong.
            is_due = read_at is None or not latest <= read_at <= now
            if is_due and self._may_run(player_id, now):
                return player_id, partial(import_totals, player_id=player_id, now=now)
        for player_id in former:
            if self._may_run(f"{player_id} (status)", now):
                job = partial(import_status, player_id=player_id, now=now)
                return f"{player_id} (status)", job
        return None


class ForecastMaker(Background):
    """Makes the bot's forecasts as soon as the rules allow. It never asks ESPN anything."""

    name = "forecasts"

    def __init__(
        self,
        session_factory: sessionmaker[Session],
        clock: Clock,
        folder: Path = HISTORY_DIR,
        seconds: float = 30,
    ) -> None:
        super().__init__(session_factory, clock)
        self._folder = folder
        self._seconds = seconds
        self._last_message = ""

    def refresh(self) -> float:
        try:
            with self._session_factory() as db:
                made = make_forecasts(db, self._clock, self._folder)
        except NoForecasts as reason:
            self._say_once(f"No forecasts: {reason}")
        except Exception as error:  # a broken bot must not stop the app
            self._say_once(f"Making forecasts failed: {error!r}")
        else:
            self._last_message = ""
            if made:
                logger.info("The bot made %s forecasts", made)
        return self._seconds

    def _say_once(self, message: str) -> None:
        """Not again every round, only when it changes."""
        if message != self._last_message:
            logger.warning(message)
        self._last_message = message


class BackupMaker(Background):
    """A backup once a day. The files themselves tell when the last one was made, so restarting
    the app doesn't make another, and a missed day is made up for soon after the start."""

    name = "backups"

    def __init__(
        self,
        session_factory: sessionmaker[Session],
        clock: Clock,
        database: Path,
        seconds: float = 60,
    ) -> None:
        super().__init__(session_factory, clock)
        self._database = database.resolve()
        self._seconds = seconds
        self._retry = _Retry(RETRY_MOST)

    def refresh(self) -> float:
        now = self._clock.now()
        try:
            if self._retry.may_run(now) and is_due(self._database, now, BACKUP_EVERY):
                logger.info("Made the backup %s", make_backup(self._database, now).name)
                self._retry.succeeded()
        except Exception as error:  # like a full disk
            self._retry.failed(now)
            logger.error("No backup was made, trying again later: %s", error)
        return self._seconds
