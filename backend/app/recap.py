"""How the games of one day went. The details were read in the background (espn/summaries.py)."""

from collections.abc import Callable
from datetime import timedelta
from typing import Annotated, Any

from fastapi import APIRouter, Query
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.auth import ClockDep, CurrentUser
from app.clock import eastern_date
from app.database import Db
from app.errors import documented
from app.games import IsoDate, has_schedule, picks_of, present
from app.models import ExitReport, Game, GameDetails, RosterPlayer
from app.schemas import (
    BestPlayer,
    GameDetailsRead,
    GameEvent,
    GamePlayer,
    GameRecap,
    Period,
    Recap,
)

router = APIRouter()

REPORTED_WITHIN = timedelta(hours=30)  # after the tip-off
BEFORE_INJURIES = ("overtime", "comeback", "late_winner")

Event = dict[str, Any]


def _exits(db: Session, details: dict[Game, GameDetails]) -> dict[str, dict[str, ExitReport]]:
    """What the injury list said about these games: by game and player, the newest report."""
    if not details:
        return {}
    first = min(game.tipoff_at for game in details)
    last = max(game.tipoff_at for game in details) + REPORTED_WITHIN
    reports = db.scalars(
        select(ExitReport)
        .where(ExitReport.reported_at > first, ExitReport.reported_at <= last)
        .order_by(ExitReport.reported_at)
    ).all()
    if not reports:
        return {}
    # A report that names no day is about the last game its team began.
    teams = {team for game in details for team in (game.home_team_id, game.away_team_id)}
    began = db.execute(
        select(Game.tipoff_at, Game.home_team_id, Game.away_team_id).where(
            Game.tipoff_at > first,
            Game.tipoff_at <= last,
            Game.status.not_in(("postponed", "cancelled")),
            or_(Game.home_team_id.in_(teams), Game.away_team_id.in_(teams)),
        )
    ).all()
    found: dict[str, dict[str, ExitReport]] = {}
    for game, row in details.items():
        for report in reports:
            player = row.players.get(report.player_id)
            if player is None:
                continue
            if not game.tipoff_at < report.reported_at <= game.tipoff_at + REPORTED_WITHIN:
                continue
            team = game.home_team_id if player["side"] == "home" else game.away_team_id
            is_this_game = (
                report.weekday == game.date.weekday()
                if report.weekday is not None
                else not any(
                    game.tipoff_at < tipoff_at <= report.reported_at and team in teams
                    for tipoff_at, *teams in began
                )
            )
            if is_this_game:
                found.setdefault(game.id, {})[report.player_id] = report
    return found


def _with_exits(row: GameDetails, exits: dict[str, ExitReport]) -> list[Event]:
    """The events, with the injuries that only the injury list knows about."""
    told = {event["player"]["id"]: event for event in row.events if event["kind"] == "injury"}
    injuries = []
    for player_id, event in told.items():
        listed = exits[player_id].body_part if player_id in exits else None
        ours = event["body_part"]
        # The list often adds the side: "ankle" in the report, "left ankle" here.
        is_better = listed and (ours is None or listed.endswith(f" {ours}"))
        injuries.append({**event, "body_part": listed if is_better else ours})
    empty = dict.fromkeys(("period", "clock", "points", "overtimes"))
    for player_id, report in exits.items():
        if player_id not in told:
            player = row.players[player_id]
            injuries.append(
                {
                    "kind": "injury",
                    "side": player["side"],
                    "player": {"id": player_id, "name": player["name"]},
                    "body_part": report.body_part,
                    **empty,
                }
            )
    first = [event for event in row.events if event["kind"] in BEFORE_INJURIES]
    last = [event for event in row.events if event["kind"] not in (*BEFORE_INJURIES, "injury")]
    return [*first, *injuries, *last]


def _read(
    row: GameDetails, events: list[Event], person: Callable[[dict[str, str]], GamePlayer]
) -> GameDetailsRead:
    def best(player: dict[str, Any]) -> BestPlayer:
        numbers = {name: player[name] for name in ("points", "rebounds", "assists")}
        return BestPlayer(player=person(player), **numbers)

    return GameDetailsRead(
        periods=[Period(**period) for period in row.periods],
        home_best=best(row.home_best),
        away_best=best(row.away_best),
        events=[
            GameEvent(**{**event, "player": event["player"] and person(event["player"])})
            for event in events
        ],
    )


def _details(db: Session, games: list[Game]) -> dict[str, GameDetailsRead]:
    rows = {
        row.game_id: row
        for row in db.scalars(
            select(GameDetails).where(GameDetails.game_id.in_([game.id for game in games]))
        )
    }
    known = {
        game: rows[game.id]
        for game in games
        if game.id in rows
        and game.status == "final"
        # Its result was corrected since, and it will be read again.
        and (rows[game.id].home_score, rows[game.id].away_score)
        == (game.home_score, game.away_score)
    }
    exits = _exits(db, known)
    events = {game.id: _with_exits(row, exits.get(game.id, {})) for game, row in known.items()}
    people = {best["id"] for row in known.values() for best in (row.home_best, row.away_best)}
    people |= {event["player"]["id"] for its in events.values() for event in its if event["player"]}
    on_rosters = set(db.scalars(select(RosterPlayer.id).where(RosterPlayer.id.in_(people))))

    def person(player: dict[str, str]) -> GamePlayer:
        return GamePlayer(id=player["id"], name=player["name"], has_page=player["id"] in on_rosters)

    return {game.id: _read(row, events[game.id], person) for game, row in known.items()}


@router.get("/recap", tags=["games"], responses=documented(401))
def get_recap(
    user: CurrentUser,
    db: Db,
    clock: ClockDep,
    day: Annotated[IsoDate | None, Query(alias="date")] = None,
) -> Recap:
    now = clock.now()
    today = eastern_date(now)
    is_final = Game.status == "final"
    day = day or db.scalar(select(func.max(Game.date)).where(is_final)) or today
    games = list(db.scalars(select(Game).where(Game.date == day).order_by(Game.tipoff_at, Game.id)))
    details = _details(db, games)
    return Recap(
        date=day,
        previous_date=db.scalar(select(func.max(Game.date)).where(is_final, Game.date < day)),
        next_date=db.scalar(select(func.min(Game.date)).where(is_final, Game.date > day)),
        has_schedule=bool(games) or has_schedule(db, day, today),
        games=[
            GameRecap(game=game, details=details.get(game.id))
            for game in present(db, games, picks_of(db, user), now)
        ],
    )
