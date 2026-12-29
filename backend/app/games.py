"""Games, picks, and when the bot's forecast may be seen."""

import re
from datetime import date, datetime
from typing import Annotated

from fastapi import APIRouter, Query
from pydantic import BeforeValidator
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from app.auth import ClockDep, CurrentUser
from app.clock import eastern_date
from app.database import Db, lock_for_writing
from app.errors import ApiError, documented
from app.espn.saving import holds_sample_data
from app.espn.scoreboard import month_name
from app.models import Game, ImportRun, Pick, Team, User
from app.records import Record, records_before
from app.reveal import is_open, is_revealed
from app.schemas import (
    BotForecast,
    GameDay,
    GameRead,
    PickCreate,
    PickPage,
    PickRead,
    PointsRead,
    TeamRead,
)
from app.scoring import point_sources, score_picks, total_points

router = APIRouter()


def _only_iso_date(value: object) -> object:
    """Pydantic also reads numbers as dates; the contract allows only YYYY-MM-DD."""
    if isinstance(value, str) and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value, re.ASCII):
        raise ValueError("Use the format YYYY-MM-DD")
    return value


IsoDate = Annotated[date, BeforeValidator(_only_iso_date)]


def picks_of(db: Session, user: User) -> list[Pick]:
    query = select(Pick).where(Pick.user_id == user.id).options(joinedload(Pick.game))
    return list(db.scalars(query))


def _has_schedule(db: Session, day: date, today: date) -> bool:
    """Whether a day without games really has none, or we just don't know."""
    before = select(Game.id).where(Game.date <= day).limit(1)
    after = select(Game.id).where(Game.date >= day).limit(1)
    if db.scalar(after):
        if db.scalar(before):
            return True
    elif day > today:  # the play-in and the playoffs are only scheduled in April
        return False
    if day == today and holds_sample_data(db):  # it may have been loaded some days ago
        return True
    # Not strftime, which writes the year 1 without zeros on some systems.
    month = day.isoformat()[:7].replace("-", "")
    return db.get(ImportRun, month_name(month)) is not None


def _team(team: Team, record: Record) -> TeamRead:
    return TeamRead(
        id=team.id,
        abbreviation=team.abbreviation,
        name=team.name,
        wins=record.wins,
        losses=record.losses,
    )


def _bot(game: Game, pick: Pick | None, now: datetime) -> BotForecast | None:
    """The forecast stays hidden until the user has picked or the game has reached its tip-off."""
    if game.forecast is None or not (pick or is_revealed(game, now)):
        return None
    return BotForecast(
        side=game.forecast.side,
        home_win_probability=game.forecast.home_win_probability,
        reasons=game.forecast.reasons,
    )


def present(db: Session, games: list[Game], picks: list[Pick], now: datetime) -> list[GameRead]:
    """Games as one user may see them. `picks` must be all of that user's picks."""
    scored = score_picks(picks)
    by_game = {pick.game_id: pick for pick in picks}
    records = records_before(db, {game.season for game in games})
    result = []
    for game in games:
        pick = by_game.get(game.id)
        pick_read = None
        if pick is not None:
            result_of_pick = scored[game.id]
            points = result_of_pick.points
            pick_read = PickRead(
                side=pick.side,
                locked_at=pick.locked_at,
                result=result_of_pick.result,
                points=None if points is None else PointsRead.model_validate(points),
                streak=result_of_pick.streak,
                points_after=result_of_pick.points_after,
            )
        result.append(
            GameRead(
                id=game.id,
                date=game.date,
                tipoff_at=game.tipoff_at,
                status=game.status,
                picks_open=is_open(game, now),
                revealed=is_revealed(game, now),
                neutral_site=game.neutral_site,
                home=_team(game.home, records.get((game.id, game.home_team_id), Record())),
                away=_team(game.away, records.get((game.id, game.away_team_id), Record())),
                home_score=game.home_score,
                away_score=game.away_score,
                winner=game.winner,
                pick=pick_read,
                bot=_bot(game, pick, now),
            )
        )
    return result


def game_or_404(db: Session, game_id: str) -> Game:
    game = db.get(Game, game_id)
    if game is None:
        raise ApiError(404, "not_found", "We can't find that game.")
    return game


@router.get("/games", tags=["games"], responses=documented(401))
def list_games(
    user: CurrentUser,
    db: Db,
    clock: ClockDep,
    day: Annotated[IsoDate | None, Query(alias="date")] = None,
) -> GameDay:
    now = clock.now()
    today = eastern_date(now)
    day = day or today
    games = list(db.scalars(select(Game).where(Game.date == day).order_by(Game.tipoff_at, Game.id)))
    return GameDay(
        date=day,
        has_schedule=bool(games) or _has_schedule(db, day, today),
        games=present(db, games, picks_of(db, user), now),
    )


@router.get("/games/{game_id}", tags=["games"], responses=documented(401, 404))
def get_game(game_id: str, user: CurrentUser, db: Db, clock: ClockDep) -> GameRead:
    game = game_or_404(db, game_id)
    return present(db, [game], picks_of(db, user), clock.now())[0]


@router.post(
    "/games/{game_id}/pick",
    tags=["games"],
    status_code=201,
    responses=documented(401, 404, 409),
)
def lock_pick(
    game_id: str, choice: PickCreate, user: CurrentUser, db: Db, clock: ClockDep
) -> GameRead:
    # An import can close the game at this very moment, so look at it only when nobody else can
    # write, and at the clock after that.
    lock_for_writing(db)
    game = game_or_404(db, game_id)
    if db.scalar(select(Pick.id).where(Pick.user_id == user.id, Pick.game_id == game.id)):
        raise ApiError(409, "already_picked", "You already locked a pick for this game.")
    now = clock.now()
    if not is_open(game, now):
        raise ApiError(409, "game_locked", "Picks for this game are closed.")
    db.add(Pick(user_id=user.id, game_id=game.id, side=choice.side, locked_at=now))
    db.commit()
    return present(db, [game], picks_of(db, user), now)[0]


@router.get("/me/picks", tags=["me"], responses=documented(401))
def list_my_picks(
    user: CurrentUser,
    db: Db,
    clock: ClockDep,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
    offset: Annotated[int, Query(ge=0)] = 0,
    earned: bool = False,
) -> PickPage:
    # All picks are needed for the points and streaks, so the list is cut here and not in SQL.
    picks = picks_of(db, user)
    scored = score_picks(picks)
    listed = [pick for pick in picks if not earned or total_points([scored[pick.game_id]]) > 0]
    games = sorted((pick.game for pick in listed), key=lambda g: (g.tipoff_at, g.id), reverse=True)
    page = games[offset : offset + limit]
    return PickPage(
        total=len(listed),
        points=total_points(scored.values()),
        sources=point_sources(scored.values()),
        games=present(db, page, picks, clock.now()),
    )
