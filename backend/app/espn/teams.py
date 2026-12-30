"""Rosters, season averages and the injury list.

Players are matched by ESPN's id in all three. If an answer has a player we can't read, the whole
import fails and the last good data stays: leaving out an injured player would show them as
available, and leaving out a line of averages as someone who hasn't played.
"""

import re
from contextlib import suppress
from dataclasses import asdict, dataclass
from datetime import date, datetime
from typing import Any

from sqlalchemy import delete, insert, select
from sqlalchemy.orm import Session

from app.clock import eastern_date
from app.database import lock_for_writing
from app.espn.client import EspnClient, EspnError
from app.espn.exits import Exit, exit_in_comment
from app.espn.saving import mark_done, roster_name, run_import
from app.former_players import keep_former
from app.models import ExitReport, Game, Injury, RosterPlayer, SeasonAverages
from app.moves import Player, record_moves, settle
from app.nba import season_of

INJURIES = "injuries"
AVERAGES = "averages"

UNREADABLE = (AttributeError, IndexError, KeyError, TypeError, ValueError)


# Rosters


@dataclass(frozen=True)
class PlayerData:
    id: str
    name: str
    jersey: str | None
    position: str | None


def _player_id(value: Any) -> str:
    if not re.fullmatch(r"[0-9]+", str(value)):
        raise ValueError(f"bad player id {value!r}")
    return str(value)


def parse_roster(payload: dict[str, Any], team_id: str) -> list[PlayerData]:
    try:
        if str(payload["team"]["id"]) != team_id:
            raise EspnError(f"ESPN sent another team's roster for team {team_id}")
        players = {
            athlete["id"]: PlayerData(
                id=_player_id(athlete["id"]),
                name=athlete["displayName"],
                jersey=athlete.get("jersey") or None,
                position=(athlete.get("position") or {}).get("abbreviation") or None,
            )
            for athlete in payload["athletes"]
        }
    except UNREADABLE as error:
        raise EspnError(f"Can't read the roster of team {team_id}: {error!r}") from error
    if not players:
        raise EspnError(f"ESPN's roster of team {team_id} is empty")
    return list(players.values())


def save_roster(db: Session, team_id: str, players: list[PlayerData], now: datetime) -> int:
    """Replace a team's roster. Players who came from another team leave that one, and
    those who are on none now keep a page (former_players.py)."""
    lock_for_writing(db)
    ids = [player.id for player in players]
    record_moves(db, team_id, [Player(p.id, p.name, p.position) for p in players], now)
    keep_former(db, team_id, ids, now)
    db.execute(
        delete(RosterPlayer).where((RosterPlayer.team_id == team_id) | RosterPlayer.id.in_(ids))
    )
    db.execute(insert(RosterPlayer), [{"team_id": team_id, **asdict(p)} for p in players])
    mark_done(db, roster_name(team_id), now)
    settle(db, now)
    return len(players)


def import_roster(db: Session, client: EspnClient, team_id: str, now: datetime) -> int:
    return run_import(
        db,
        lambda: client.roster(team_id),
        lambda payload: save_roster(db, team_id, parse_roster(payload, team_id), now),
    )


# Season averages


@dataclass(frozen=True)
class AveragesData:
    player_id: str
    games: int
    minutes: float
    points: float
    rebounds: float
    assists: float
    steals: float
    blocks: float
    field_goal_pct: float | None
    three_point_pct: float | None
    free_throw_pct: float | None


def _player_averages(athlete: dict[str, Any], names: dict[str, list[str]]) -> AveragesData:
    values: dict[tuple[str, str], float] = {}
    for category in athlete["categories"]:
        name = category["name"]
        for stat, value in zip(names[name], category["values"], strict=True):
            values[name, stat] = value

    def average(category: str, stat: str) -> float:
        return round(float(values[category, stat]), 1)

    def percentage(kind: str) -> float | None:
        attempts = values["offensive", f"{kind}sAttempted"]
        return average("offensive", f"{kind}Pct") if attempts > 0 else None

    return AveragesData(
        player_id=_player_id(athlete["athlete"]["id"]),
        games=int(values["general", "gamesPlayed"]),
        minutes=average("general", "avgMinutes"),
        points=average("offensive", "avgPoints"),
        rebounds=average("general", "avgRebounds"),
        assists=average("offensive", "avgAssists"),
        steals=average("defensive", "avgSteals"),
        blocks=average("defensive", "avgBlocks"),
        field_goal_pct=percentage("fieldGoal"),
        three_point_pct=percentage("threePointFieldGoal"),
        free_throw_pct=percentage("freeThrow"),
    )


def parse_averages(payload: dict[str, Any], season: int) -> list[AveragesData]:
    """The players who have played. ESPN sends numbers without names; the names come once, at
    the top of the answer, so every number is looked up by name."""
    try:
        if payload["requestedSeason"]["year"] != season:
            raise EspnError(f"ESPN sent another season's averages, not {season}")
        if payload["pagination"]["count"] != len(payload["athletes"]):
            raise EspnError("ESPN's averages are incomplete")
        names = {category["name"]: category["names"] for category in payload["categories"]}
        players = [_player_averages(athlete, names) for athlete in payload["athletes"]]
    except UNREADABLE as error:
        raise EspnError(f"Can't read ESPN's averages: {error!r}") from error
    return [player for player in players if player.games >= 1]


def save_averages(db: Session, season: int, players: list[AveragesData], now: datetime) -> int:
    if not players and _season_started(db, season):
        raise EspnError("ESPN's averages are empty in the middle of a season")
    db.execute(delete(SeasonAverages))
    if players:
        db.execute(insert(SeasonAverages), [{"season": season, **asdict(p)} for p in players])
    mark_done(db, AVERAGES, now)
    return len(players)


def _season_started(db: Session, season: int) -> bool:
    played = select(Game.id).where(
        Game.season == season, Game.counts_for_record, Game.status == "final"
    )
    saved = select(SeasonAverages.player_id).where(SeasonAverages.season == season)
    return any(db.scalar(query.limit(1)) is not None for query in (played, saved))


def import_averages(db: Session, client: EspnClient, now: datetime) -> int:
    season = season_of(eastern_date(now))
    return run_import(
        db,
        lambda: client.averages(season),
        lambda payload: save_averages(db, season, parse_averages(payload, season), now),
    )


# Injuries


@dataclass(frozen=True)
class InjuryData:
    player_id: str
    status: str
    reason: str | None
    expected_return: date | None
    updated_at: datetime | None
    game_time_decision: bool = False


STATUS_BY_LABEL = {"out": "out", "day-to-day": "questionable"}
NO_REASON = {"", "not specified", "undisclosed", "unknown", "other"}
KEEP_CAPITAL = {"Achilles"}


def _linked_player_id(athlete: dict[str, Any]) -> str:
    """The injury list has no id for the player, only links such as /player/_/id/4397183/name."""
    addresses = [link.get("href") for link in athlete.get("links") or []]
    ids = {
        match[1]
        for address in addresses
        if (match := re.search(r"/player/(?:[a-z]+/)?_/id/([0-9]+)", str(address)))
    }
    if len(ids) != 1:
        raise ValueError(f"no single player id for {athlete.get('displayName')}")
    return ids.pop()


def _reason(details: dict[str, Any]) -> str | None:
    """Our own short text from ESPN's side and body part, such as "Left groin"."""
    part = str(details.get("type") or "").strip()
    if part.lower() in NO_REASON:
        return None
    side = details.get("side")
    if side not in ("Left", "Right"):
        return part
    return f"{side} {part if part in KEEP_CAPITAL else part.lower()}"


def _moment(value: Any) -> datetime | None:
    try:
        moment = datetime.fromisoformat(value)
    except (TypeError, ValueError):
        return None
    return moment if moment.tzinfo else None


def _day(value: Any) -> date | None:
    try:
        return date.fromisoformat(value)
    except (TypeError, ValueError):
        return None


def _is_game_time_decision(details: dict[str, Any]) -> bool:
    """ESPN's second status. Once a player missed one game, the first one stays "Out" also when he
    may play in the next."""
    fantasy = details.get("fantasyStatus")
    return isinstance(fantasy, dict) and fantasy.get("abbreviation") == "GTD"


def _injury(entry: dict[str, Any]) -> InjuryData:
    details = entry.get("details") or {}
    return InjuryData(
        player_id=_linked_player_id(entry["athlete"]),
        status=STATUS_BY_LABEL.get(str(entry.get("status")).lower(), "unknown"),
        reason=_reason(details),
        expected_return=_day(details.get("returnDate")),
        updated_at=_moment(entry.get("date")),
        game_time_decision=_is_game_time_decision(details),
    )


def parse_injuries(payload: dict[str, Any]) -> list[InjuryData]:
    try:
        entries = [_injury(entry) for team in payload["injuries"] for entry in team["injuries"]]
    except UNREADABLE as error:
        raise EspnError(f"Can't read ESPN's injury list: {error!r}") from error
    if not entries:
        # Some player is always injured. An empty list would make everybody available.
        raise EspnError("ESPN's injury list is empty")
    newest: dict[str, InjuryData] = {}
    for injury in entries:
        other = newest.get(injury.player_id)
        if other is None or _age_key(injury) > _age_key(other):
            newest[injury.player_id] = injury
    return list(newest.values())


def _age_key(injury: InjuryData) -> float:
    return injury.updated_at.timestamp() if injury.updated_at else 0


def parse_exits(payload: dict[str, Any]) -> list[Exit]:
    """Who the list says had to leave a game. Nothing depends on a single one, so a broken entry is
    only left out."""
    found = []
    for entry in (entry for team in payload["injuries"] for entry in team["injuries"]):
        with suppress(*UNREADABLE):
            details = entry.get("details") or {}
            comment, kind = entry.get("shortComment") or "", details.get("type") or ""
            has_left, weekday = exit_in_comment(str(comment), str(kind))
            reported_at = _moment(entry.get("date"))
            if has_left and reported_at is not None:
                part = _reason(details)
                found.append(
                    Exit(
                        player_id=_linked_player_id(entry["athlete"]),
                        reported_at=reported_at,
                        weekday=weekday,
                        body_part=part and part.lower(),
                    )
                )
    return found


def save_exits(db: Session, exits: list[Exit]) -> None:
    """Only adds. The list forgets them, and we don't."""
    for found in exits:
        db.merge(ExitReport(**asdict(found)))


def save_injuries(db: Session, injuries: list[InjuryData], now: datetime) -> int:
    db.execute(delete(Injury))
    db.execute(insert(Injury), [asdict(injury) for injury in injuries])
    mark_done(db, INJURIES, now)
    return len(injuries)


def import_injuries(db: Session, client: EspnClient, now: datetime) -> int:
    def save(payload: dict[str, Any]) -> int:
        saved = save_injuries(db, parse_injuries(payload), now)
        save_exits(db, parse_exits(payload))
        return saved

    return run_import(db, client.injuries, save)
