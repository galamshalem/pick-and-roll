"""Players who keep their page although they are on no roster: without a team, or retired.

- Whoever leaves a roster is written down with it, in the same transaction (`keep_former`). Between
  two teams that can be for an hour. Back on any roster, the player is forgotten here.
- `add_missing` finds those who were gone before: everybody who played this season or whom we saw
  leave, and the players of our own lists (leaders.py, all_stars.py) whose id we know.
- ESPN says "Free Agent" also for those who play in other leagues, and "Inactive" for the retired.
  Only the last word makes somebody retired. It comes with every career, and once a week by itself
  (TotalsRefresher).

A roster has the last word: a player on one is never treated as a former one.
"""

from collections.abc import Collection
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any, Literal

from sqlalchemy import delete, func, literal, null, or_, select, union_all
from sqlalchemy.dialects.sqlite import insert
from sqlalchemy.orm import Session

from app.all_stars import PLAYERS
from app.clock import eastern_date
from app.database import lock_for_writing
from app.espn.client import EspnClient, UnusableAnswer
from app.espn.saving import holds_sample_data, roster_name, run_import
from app.leaders import LEADERS
from app.models import FormerPlayer, Game, GameDetails, ImportRun, PlayerMove, RosterPlayer
from app.nba import TEAM_IDS, season_of

RosterStatus = Literal["on_team", "no_team", "retired"]

ROSTERS_WITHIN = timedelta(days=1)  # older rosters don't tell who is on no team
# Most who leave a roster are on another one within the hour.
FIRST_CHECK_AFTER = timedelta(hours=2)
CHECK_EVERY = timedelta(days=7)


@dataclass(frozen=True)
class KnownPlayer:
    id: str
    name: str
    jersey: str | None
    position: str | None
    roster_status: RosterStatus
    team_id: str | None


def _is_former() -> Any:
    return FormerPlayer.id.not_in(select(RosterPlayer.id))


def known_players(db: Session, player_id: str | None = None) -> list[KnownPlayer]:
    """Everybody who has a page, ordered by name, or only this one."""
    on_team = select(
        RosterPlayer.id,
        RosterPlayer.name.label("name"),
        RosterPlayer.jersey,
        RosterPlayer.position,
        literal("on_team"),
        RosterPlayer.team_id,
    )
    former = select(
        FormerPlayer.id,
        FormerPlayer.name,
        FormerPlayer.jersey,
        FormerPlayer.position,
        FormerPlayer.status,
        null(),
    ).where(_is_former())
    if player_id is not None:
        on_team = on_team.where(RosterPlayer.id == player_id)
        former = former.where(FormerPlayer.id == player_id)
    both = union_all(on_team, former)
    return [KnownPlayer(*row) for row in db.execute(both.order_by("name", "id"))]


def with_page(db: Session, player_ids: Collection[str]) -> set[str]:
    return {
        *db.scalars(select(RosterPlayer.id).where(RosterPlayer.id.in_(player_ids))),
        *db.scalars(select(FormerPlayer.id).where(FormerPlayer.id.in_(player_ids))),
    }


# Who is one


def keep_former(db: Session, team_id: str, incoming: Collection[str], now: datetime) -> None:
    """While a new roster is saved, before the old one is deleted."""
    gone = db.scalars(
        select(RosterPlayer).where(
            RosterPlayer.team_id == team_id, RosterPlayer.id.not_in(incoming)
        )
    )
    for player in gone.all():
        db.merge(
            FormerPlayer(
                id=player.id,
                name=player.name,
                jersey=player.jersey,
                position=player.position,
                status="no_team",
                left_at=now,
                checked_at=None,
            )
        )
    db.flush()
    db.execute(delete(FormerPlayer).where(FormerPlayer.id.in_(incoming)))


def add_missing(db: Session, now: datetime) -> bool:
    """Whether all rosters are new enough to tell. Repeating it changes nothing."""
    if holds_sample_data(db):
        return True
    rosters = {roster_name(team_id) for team_id in TEAM_IDS}
    read = select(func.count(ImportRun.name)).where(
        ImportRun.name.in_(rosters), ImportRun.succeeded_at > now - ROSTERS_WITHIN
    )
    if db.scalar(read) != len(rosters):
        return False
    lock_for_writing(db)

    # The best source of a name last. For those who played, the name in their newest game.
    found: dict[str, dict[str, Any]] = {}
    for name, player_id in PLAYERS.items():
        found[player_id] = {"name": name}
    for leaders in LEADERS.values():
        for name, _, leader_id in leaders:
            if leader_id is not None:
                found[leader_id] = {"name": name}
    player = func.json_each(GameDetails.players).table_valued("key", "value")
    played = (
        select(player.c.key, func.json_extract(player.c.value, "$.name"))
        .select_from(GameDetails)
        .join(Game, Game.id == GameDetails.game_id)
        .join(player, literal(True))
        .where(
            Game.season == season_of(eastern_date(now)),
            player.c.key.not_in(select(RosterPlayer.id)),
        )
        .order_by(Game.tipoff_at)
    )
    for player_id, name in db.execute(played):
        found[player_id] = {"name": name}
    away = select(PlayerMove).where(PlayerMove.to_team_id.is_(None)).order_by(PlayerMove.left_at)
    for move in db.scalars(away):
        found[move.player_id] = {
            "name": move.name,
            "position": move.position,
            "left_at": move.left_at,
        }

    known = {*db.scalars(select(RosterPlayer.id)), *db.scalars(select(FormerPlayer.id))}
    empty = {"jersey": None, "position": None, "left_at": None, "checked_at": None}
    new = [
        {**empty, "id": player_id, "status": "no_team", **facts}
        for player_id, facts in found.items()
        if player_id not in known
    ]
    if new:
        db.execute(insert(FormerPlayer), new)
    return True


# Retired or not


def save_status(db: Session, player_id: str, answer: dict[str, Any], now: datetime) -> int:
    """From ESPN's answer about the player. For somebody on a roster it changes nothing."""
    lock_for_writing(db)
    player = db.scalar(select(FormerPlayer).where(FormerPlayer.id == player_id, _is_former()))
    if player is None:
        return 0
    try:
        athlete = answer["athlete"]
        if str(athlete["id"]) != player_id:
            raise ValueError("another player")
        status = str(athlete["status"]["name"])
        name, jersey = athlete.get("displayName"), athlete.get("jersey")
        position = (athlete.get("position") or {}).get("abbreviation")
    except (AttributeError, KeyError, TypeError, ValueError) as error:
        raise UnusableAnswer(f"Can't read the status of player {player_id}: {error!r}") from error
    player.status = "retired" if status == "Inactive" else "no_team"
    player.name = str(name or player.name)
    player.jersey = player.jersey or (str(jersey) if jersey else None)
    player.position = player.position or (str(position) if position else None)
    player.checked_at = now
    db.flush()
    return 1


def import_status(db: Session, client: EspnClient, player_id: str, now: datetime) -> int:
    return run_import(
        db,
        lambda: client.player(player_id),
        lambda answer: save_status(db, player_id, answer, now),
    )


def to_check(db: Session, now: datetime) -> list[str]:
    """Whose status should be read now, those who never were first."""
    query = (
        select(FormerPlayer.id)
        .where(
            _is_former(),
            or_(
                FormerPlayer.checked_at.is_(None)
                & (
                    FormerPlayer.left_at.is_(None)
                    | (FormerPlayer.left_at <= now - FIRST_CHECK_AFTER)
                ),
                FormerPlayer.checked_at <= now - CHECK_EVERY,
                FormerPlayer.checked_at > now,  # the computer's clock was wrong
            ),
        )
        .order_by(FormerPlayer.checked_at.asc().nulls_first(), FormerPlayer.id)
    )
    return list(db.scalars(query))
