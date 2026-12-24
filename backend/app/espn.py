"""Everything that touches ESPN: fetching the scoreboard, reading it, saving games.

This is the only module that contacts ESPN, and API requests never call it.

    uv run python -m app.espn 2026-12-25      # one day (US Eastern)
    uv run python -m app.espn 2026-10 2026-11 # whole months
"""

import argparse
import logging
import re
import sys
import time
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any

import httpx2 as httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.clock import eastern_date
from app.config import load_settings
from app.database import create_tables, make_engine, make_session_factory
from app.models import Forecast, Game, Meta, Pick, Team
from app.records import Record

logger = logging.getLogger(__name__)

SCOREBOARD_URL = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard"
TIMEOUT_SECONDS = 15
MONTH_LIMIT = 300  # a full month has about 240 games

# ESPN's ids for the 30 NBA teams. All-Star and foreign exhibition teams have other ids.
NBA_TEAM_IDS = frozenset(str(number) for number in range(1, 31))
REGULAR_SEASON = 2
SEASON_TYPES = frozenset({REGULAR_SEASON, 3, 5})  # and playoffs, play-in; not preseason (1)
CUP_FINAL = "CC"  # a real game, but it doesn't count in the standings

STATUS_BY_NAME = {
    "STATUS_POSTPONED": "postponed",
    "STATUS_CANCELED": "cancelled",
    "STATUS_CANCELLED": "cancelled",
}
STATUS_BY_STATE = {"pre": "scheduled", "in": "live"}


class EspnError(Exception):
    """ESPN could not be reached, or its answer made no sense."""


class EspnClient:
    def __init__(self, transport: httpx.BaseTransport | None = None) -> None:
        self._transport = transport

    def fetch(self, dates: str) -> dict[str, Any]:
        """The scoreboard of one day (YYYYMMDD) or one month (YYYYMM)."""
        params = {"dates": dates}
        if len(dates) == 6:
            params["limit"] = str(MONTH_LIMIT)
        try:
            with httpx.Client(timeout=TIMEOUT_SECONDS, transport=self._transport) as client:
                response = client.get(
                    SCOREBOARD_URL, params=params, headers={"User-Agent": "nba-schedule/0.1"}
                )
                response.raise_for_status()
                payload = response.json()
        except (httpx.HTTPError, ValueError) as error:
            raise EspnError(f"ESPN request for {dates} failed: {type(error).__name__}") from error
        if not isinstance(payload, dict) or not isinstance(payload.get("events"), list):
            raise EspnError(f"ESPN's answer for {dates} has no list of events")
        if len(payload["events"]) >= MONTH_LIMIT:
            logger.warning("ESPN's answer for %s may be cut off", dates)
        return payload


@dataclass(frozen=True)
class TeamData:
    id: str
    abbreviation: str
    name: str
    score: int | None
    record: Record | None  # before this game


@dataclass(frozen=True)
class GameData:
    espn_id: str
    season: int
    counts_for_record: bool
    tipoff_at: datetime
    status: str | None  # None: ESPN sent a status we don't know
    neutral_site: bool
    home: TeamData
    away: TeamData
    winner: str | None
    makeup_from: tuple[int, int] | None  # month and day of the postponed game it replaces


def _score(competitor: dict[str, Any]) -> int | None:
    value = str(competitor.get("score", ""))
    return int(value) if value.isdecimal() else None


def _winner(home: dict[str, Any], away: dict[str, Any]) -> str | None:
    flags = (home.get("winner") is True, away.get("winner") is True)
    if flags[0] != flags[1]:
        return "home" if flags[0] else "away"
    scores = (_score(home), _score(away))
    if None in scores or scores[0] == scores[1]:
        return None
    return "home" if scores[0] > scores[1] else "away"


def _status(status_type: dict[str, Any], winner: str | None) -> str | None:
    """Our status, or None if ESPN's is unknown or contradicts itself."""
    name, state = status_type.get("name"), status_type.get("state")
    if name in STATUS_BY_NAME:
        return STATUS_BY_NAME[name]
    if state == "post":
        return "final" if status_type.get("completed") is True and winner else None
    return STATUS_BY_STATE.get(state)


def _record_before(
    competitor: dict[str, Any], status: str | None, counts: bool, won: bool
) -> Record | None:
    if status not in ("scheduled", "live", "final"):
        # On a postponed game ESPN shows today's record, not the one from that day.
        return None
    for record in competitor.get("records") or []:
        match = re.fullmatch(r"(\d+)-(\d+)", str(record.get("summary", "")))
        if record.get("type") == "total" and match:
            wins, losses = int(match[1]), int(match[2])
            if status == "final" and counts:  # it already includes this game
                wins, losses = wins - won, losses - (not won)
            return Record(wins, losses) if min(wins, losses) >= 0 else None
    return None


MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")


def _makeup_from(competition: dict[str, Any]) -> tuple[int, int] | None:
    """Read a note such as "Makeup from Jan 24"."""
    for note in competition.get("notes") or []:
        match = re.search(r"Makeup from ([A-Z][a-z]{2})[a-z]*\.? (\d{1,2})", _headline(note))
        if match and match[1] in MONTHS:
            return MONTHS.index(match[1]) + 1, int(match[2])
    return None


def _headline(note: dict[str, Any]) -> str:
    return str(note.get("headline") or "")


def _parse_event(event: dict[str, Any]) -> GameData | None:
    """One game, or None if it isn't part of the NBA schedule we show."""
    competition = event["competitions"][0]
    season_type = event["season"]["type"]
    sides = {team["homeAway"]: team for team in competition["competitors"]}
    home, away = sides["home"], sides["away"]
    if season_type not in SEASON_TYPES or not {home["team"]["id"], away["team"]["id"]} <= (
        NBA_TEAM_IDS
    ):
        return None
    counts = season_type == REGULAR_SEASON and competition["type"]["abbreviation"] != CUP_FINAL
    winner = _winner(home, away)
    status = _status(event["status"]["type"], winner)
    if status != "final":
        winner = None
    has_scores = status in ("live", "final")
    tipoff_at = datetime.fromisoformat(event["date"])
    if tipoff_at.tzinfo is None:
        raise ValueError("tip-off has no time zone")

    def team(side: str, competitor: dict[str, Any]) -> TeamData:
        return TeamData(
            id=competitor["team"]["id"],
            abbreviation=competitor["team"]["abbreviation"],
            name=competitor["team"]["displayName"],
            score=_score(competitor) if has_scores else None,
            record=_record_before(competitor, status, counts, winner == side),
        )

    return GameData(
        espn_id=event["id"],
        season=int(event["season"]["year"]),
        counts_for_record=counts,
        tipoff_at=tipoff_at,
        status=status,
        neutral_site=bool(competition.get("neutralSite")),
        home=team("home", home),
        away=team("away", away),
        winner=winner,
        makeup_from=_makeup_from(competition),
    )


def parse_scoreboard(payload: dict[str, Any]) -> list[GameData]:
    """The games in an answer. One broken event never stops the others."""
    games = []
    for event in payload["events"]:
        try:
            game = _parse_event(event)
        except (AttributeError, IndexError, KeyError, TypeError, ValueError) as error:
            event_id = event.get("id") if isinstance(event, dict) else None
            logger.warning("Skipped ESPN event %s: %r", event_id, error)
            continue
        if game is not None:
            games.append(game)
    return games


def _find_original(db: Session, data: GameData) -> Game | None:
    """The postponed game that this game makes up for."""
    if data.makeup_from is None:
        return None
    candidates = db.scalars(
        select(Game).where(
            Game.season == data.season,
            Game.home_team_id == data.home.id,
            Game.away_team_id == data.away.id,
            Game.status.in_(("scheduled", "postponed")),
            Game.espn_id != data.espn_id,
        )
    )
    return next((g for g in candidates if (g.date.month, g.date.day) == data.makeup_from), None)


def _find_row(db: Session, data: GameData) -> Game | None:
    """The saved game this event updates.

    ESPN gives the makeup of a postponed game a new id. We keep the original game, so picks
    stay on it, and let the new event update it from now on.
    """
    row = db.scalar(select(Game).where(Game.espn_id == data.espn_id))
    original = _find_original(db, data)
    if original is None:
        return row
    if row is not None:  # the makeup game was saved before ESPN said what it was
        in_use = db.scalar(select(Pick.id).where(Pick.game_id == row.id).limit(1)) or db.get(
            Forecast, row.id
        )
        if in_use or row.id != row.espn_id:
            logger.warning(
                "Can't join makeup game %s with %s: both are in use", row.id, original.id
            )
            return row
        db.delete(row)
        db.flush()
    original.espn_id = data.espn_id
    return original


def _save_record(row: Game, side: str, record: Record | None) -> None:
    if record is None:
        return
    saved = (getattr(row, f"espn_{side}_wins"), getattr(row, f"espn_{side}_losses"))
    # Just after a game ends ESPN may not have added it to the record yet. Taking the result
    # off would then give one game too few, so never go back to fewer games than we knew.
    if None in saved or record.games >= sum(saved):
        setattr(row, f"espn_{side}_wins", record.wins)
        setattr(row, f"espn_{side}_losses", record.losses)


def save_games(db: Session, games: Iterable[GameData]) -> int:
    """Create or update games, without committing. Returns how many were saved."""
    saved = 0
    for data in sorted(games, key=lambda game: (game.tipoff_at, game.espn_id)):
        if data.status is None:
            logger.warning("Unknown ESPN status on game %s; keeping what we had", data.espn_id)
            continue
        row = _find_row(db, data)
        if row is None and db.get(Game, data.espn_id) is not None:
            continue  # the old event of a postponed game that now has a makeup date
        for team in (data.home, data.away):
            db.merge(Team(id=team.id, abbreviation=team.abbreviation, name=team.name))
        if row is None:
            row = Game(id=data.espn_id, espn_id=data.espn_id)
            db.add(row)
        row.season = data.season
        row.counts_for_record = data.counts_for_record
        row.date = eastern_date(data.tipoff_at)
        row.tipoff_at = data.tipoff_at
        row.status = data.status
        row.neutral_site = data.neutral_site
        row.home_team_id = data.home.id
        row.away_team_id = data.away.id
        row.home_score = data.home.score
        row.away_score = data.away.score
        row.winner = data.winner
        _save_record(row, "home", data.home.record)
        _save_record(row, "away", data.away.record)
        db.flush()
        saved += 1
    return saved


SAMPLE_KEY = "sample_data"


def holds_sample_data(db: Session) -> bool:
    return db.get(Meta, SAMPLE_KEY) is not None


def import_games(db: Session, client: EspnClient, dates: str) -> int:
    """Fetch one day (YYYYMMDD) or month (YYYYMM) and save it, all or nothing."""
    if holds_sample_data(db):
        raise EspnError("This database holds sample data. Use another DATABASE_PATH.")
    db.rollback()  # hold no transaction while waiting for ESPN
    games = parse_scoreboard(client.fetch(dates))
    try:
        saved = save_games(db, games)
        db.commit()
    except Exception:
        db.rollback()
        raise
    return saved


def _day_or_month(text: str) -> str:
    try:
        if re.fullmatch(r"\d{4}-\d{2}", text):
            date.fromisoformat(f"{text}-01")
        elif re.fullmatch(r"\d{4}-\d{2}-\d{2}", text):
            date.fromisoformat(text)
        else:
            raise ValueError
    except ValueError:
        raise argparse.ArgumentTypeError(f"{text!r} is not YYYY-MM-DD or YYYY-MM") from None
    return text.replace("-", "")


def main(arguments: list[str] | None = None, client: EspnClient | None = None) -> int:
    parser = argparse.ArgumentParser(description="Import NBA games from ESPN.")
    parser.add_argument("dates", nargs="+", type=_day_or_month, metavar="YYYY-MM[-DD]")
    options = parser.parse_args(arguments)
    engine = make_engine(load_settings().database_path)
    create_tables(engine)
    client = client or EspnClient()
    failed = False
    with make_session_factory(engine)() as db:
        for number, dates in enumerate(options.dates):
            if number:
                time.sleep(1)  # be polite
            try:
                print(f"{dates}: saved {import_games(db, client, dates)} games")
            except EspnError as error:
                print(f"{dates}: {error}", file=sys.stderr)
                failed = True
    engine.dispose()
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
