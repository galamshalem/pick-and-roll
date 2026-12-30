"""The list of players and the player pages."""

from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Request
from fastapi.concurrency import run_in_threadpool
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.all_stars import with_all_stars
from app.all_time import all_time_places
from app.auth import ClockDep, CurrentUser
from app.careers import Careers, SavedCareer
from app.database import Db, without_database
from app.errors import ApiError, documented
from app.espn.teams import INJURIES
from app.models import ImportRun, Injury, RosterPlayer, Team
from app.nba import TEAM_ID_OF_NAME
from app.nicknames import NICKNAMES
from app.schemas import Career, PlayerPage, PlayerSummary, TeamSummary
from app.teams import availabilities

router = APIRouter(prefix="/players", tags=["teams"], responses=documented(401))


def get_careers(request: Request) -> Careers:
    return request.app.state.careers


def _on_a_roster(db: Session, player_id: str) -> RosterPlayer:
    player = db.get(RosterPlayer, player_id)
    if player is None:
        raise ApiError(404, "not_found", "We can't find that player.")
    return player


@router.get("")
def list_players(_user: CurrentUser, db: Db) -> list[PlayerSummary]:
    players = db.scalars(select(RosterPlayer).order_by(RosterPlayer.name, RosterPlayer.id))
    return [PlayerSummary.model_validate(player) for player in players]


@router.get("/{player_id}", responses=documented(404))
async def get_player(
    player_id: str,
    _user: CurrentUser,
    db: Db,
    clock: ClockDep,
    careers: Annotated[Careers, Depends(get_careers)],
) -> PlayerPage:
    await run_in_threadpool(_on_a_roster, db, player_id)  # before asking ESPN
    async with without_database(db):
        saved = await run_in_threadpool(careers.get, player_id)
    # Read after waiting, so a trade or an injury from just now shows.
    return await run_in_threadpool(_page, db, player_id, saved, clock.now())


def _answer(player_id: str, career: Career) -> Career:
    """With what our own lists say today, so that a change also counts for a saved career."""
    teams = [
        team.model_copy(update={"team_id": TEAM_ID_OF_NAME.get(team.name)}) for team in career.teams
    ]
    return with_all_stars(player_id, career.model_copy(update={"teams": teams}))


def _page(db: Session, player_id: str, saved: SavedCareer | None, now: datetime) -> PlayerPage:
    report_loaded = db.get(ImportRun, INJURIES) is not None
    player = _on_a_roster(db, player_id)
    return PlayerPage(
        id=player.id,
        name=player.name,
        nicknames=list(NICKNAMES.get(player.id, ())),
        jersey=player.jersey,
        position=player.position,
        team=TeamSummary.model_validate(db.get_one(Team, player.team_id)),
        availability=availabilities(
            db, player.team_id, {player.id: db.get(Injury, player.id)}, report_loaded, now
        )[player.id],
        all_time=all_time_places(db, player.id),
        career=_answer(player.id, saved.career) if saved else None,
        career_updated_at=saved.fetched_at if saved else None,
    )
