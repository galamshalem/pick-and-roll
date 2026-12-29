"""Games: reading ESPN's scoreboard and saving it."""

import logging
import re
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.clock import Clock, eastern_date
from app.database import lock_for_writing
from app.espn.client import MONTH_LIMIT, EspnClient, EspnError
from app.espn.saving import mark_done, run_import
from app.models import Forecast, Game, Pick, Team
from app.nba import TEAM_IDS
from app.records import Record
from app.reveal import is_revealed

logger = logging.getLogger(__name__)

PRESEASON = 1
REGULAR_SEASON = 2
SEASON_TYPES = frozenset({REGULAR_SEASON, 3, 5})  # and playoffs, play-in; not preseason
CUP_FINAL = "CC"  # a real game, but it doesn't count in the standings

UNREADABLE = (AttributeError, IndexError, KeyError, TypeError, ValueError)

STATUS_BY_NAME = {
    "STATUS_POSTPONED": "postponed",
    "STATUS_CANCELED": "cancelled",
    "STATUS_CANCELLED": "cancelled",
}
STATUS_BY_STATE = {"pre": "scheduled", "in": "live"}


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
    season_type: int
    counts_for_record: bool
    tipoff_at: datetime
    status: str | None  # None: ESPN sent a status we don't know
    neutral_site: bool
    home: TeamData
    away: TeamData
    winner: str | None
    makeup_from: tuple[int, int] | None  # month and day of the postponed game it replaces
    has_time: bool = True  # False: `tipoff_at` is only a placeholder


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
        TEAM_IDS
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
        season_type=season_type,
        counts_for_record=counts,
        tipoff_at=tipoff_at,
        status=status,
        neutral_site=bool(competition.get("neutralSite")),
        home=team("home", home),
        away=team("away", away),
        winner=winner,
        makeup_from=_makeup_from(competition),
        has_time=status != "scheduled" or competition.get("timeValid") is not False,
    )


def read_scoreboard(payload: dict[str, Any]) -> tuple[list[GameData], list[str]]:
    """The games in an answer, and what is missing from them. One broken event never stops the
    others."""
    games, problems = [], []
    for event in payload["events"]:
        try:
            game = _parse_event(event)
        except UNREADABLE as error:
            event_id = event.get("id") if isinstance(event, dict) else None
            logger.warning("Skipped ESPN event %s: %r", event_id, error)
            if not _surely_no_result(event):
                problems.append(f"game {event_id} can't be read")
            continue
        if game is not None:
            games.append(game)
    return games, problems


def _surely_no_result(event: Any) -> bool:
    """A broken event that no record or rating needs: preseason, or not started."""
    try:
        return event["season"]["type"] == PRESEASON or event["status"]["type"]["state"] == "pre"
    except UNREADABLE:
        return False


def parse_scoreboard(payload: dict[str, Any]) -> list[GameData]:
    return read_scoreboard(payload)[0]


def _find_original(db: Session, data: GameData) -> Game | None:
    """The postponed game that this game makes up for."""
    if data.makeup_from is None:
        return None
    candidates = db.scalars(
        select(Game).where(
            Game.season == data.season,
            Game.home_team_id == data.home.id,
            Game.away_team_id == data.away.id,
            # "live" too: it can be stopped, and get a new date before we hear that it was.
            Game.status.in_(("scheduled", "postponed", "live")),
            Game.espn_id != data.espn_id,
        )
    )
    return next((g for g in candidates if (g.date.month, g.date.day) == data.makeup_from), None)


def _find_row(db: Session, data: GameData, clock: Clock) -> Game | None:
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
            if is_revealed(original, clock.now()):  # still the same game to the people
                row.revealed = True
            return row
        if is_revealed(row, clock.now()):
            original.revealed = True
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


def save_games(db: Session, games: Iterable[GameData], clock: Clock) -> int:
    """Create or update games, without committing. Returns how many were saved."""
    lock_for_writing(db)
    saved = 0
    for data in sorted(games, key=lambda game: (game.tipoff_at, game.espn_id)):
        if data.status is None:
            logger.warning("Unknown ESPN status on game %s; keeping what we had", data.espn_id)
            continue
        row = _find_row(db, data, clock)
        if row is None and db.get(Game, data.espn_id) is not None:
            continue  # the old event of a postponed game that now has a makeup date
        if not data.has_time:
            # A made-up time would close the game for good at the wrong moment. Like a postponed
            # game, it keeps its picks and opens again with a real time. A new one waits for that.
            if row is None:
                logger.info("Game %s has no time yet; leaving it out", data.espn_id)
                continue
            if is_revealed(row, clock.now()):
                row.revealed = True
            row.status = "postponed"
            db.flush()
            saved += 1
            continue
        for team in (data.home, data.away):
            db.merge(Team(id=team.id, abbreviation=team.abbreviation, name=team.name))
        if row is None:
            row = Game(id=data.espn_id, espn_id=data.espn_id)
            db.add(row)
        elif is_revealed(row, clock.now()):  # by what we knew until now
            row.revealed = True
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
        if is_revealed(row, clock.now()):
            row.revealed = True
        _save_record(row, "home", data.home.record)
        _save_record(row, "away", data.away.record)
        db.flush()
        saved += 1
    return saved


def import_games(db: Session, client: EspnClient, dates: str, clock: Clock) -> int:
    """Fetch one day (YYYYMMDD) or month (YYYYMM) and save it. Returns how many games."""
    return run_import(
        db,
        lambda: client.scoreboard(dates),
        lambda payload: save_games(db, parse_scoreboard(payload), clock),
    )


def month_name(month: str) -> str:
    return f"games:{month}"


def import_month(db: Session, client: EspnClient, month: str, clock: Clock) -> int:
    """Fetch a month (YYYYMM), save it, and remember that it is complete.

    If something is missing, the rest is saved, but the month is not marked and this raises.
    """
    asked_at = clock.now()

    def save(payload: dict[str, Any]) -> tuple[int, list[str]]:
        games, problems = read_scoreboard(payload)
        saved = save_games(db, games, clock)
        if not payload["events"] and month[4:] not in ("07", "08", "09"):
            problems.append("ESPN sent no games")
        if len(payload["events"]) >= MONTH_LIMIT:
            problems.append("the answer may be cut off")
        for game in games:
            if game.status is None and _find_row(db, game, clock) is None:
                problems.append(f"game {game.espn_id} has an unknown status")
        if not problems:
            mark_done(db, month_name(month), asked_at)
        return saved, problems

    saved, problems = run_import(db, lambda: client.scoreboard(month), save)
    if problems:
        raise EspnError(f"{month} is not complete: {'; '.join(problems[:3])}")
    return saved
