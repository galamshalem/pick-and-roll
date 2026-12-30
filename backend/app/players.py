"""The list of players and the player pages."""

from datetime import date, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Request
from fastapi.concurrency import run_in_threadpool
from sqlalchemy.orm import Session

from app.all_stars import with_all_stars
from app.all_time import all_time_places
from app.auth import ClockDep, CurrentUser
from app.careers import Careers, SavedCareer
from app.clock import eastern_date
from app.database import Db, without_database
from app.errors import ApiError, documented
from app.espn.teams import INJURIES
from app.former_players import KnownPlayer, known_players
from app.models import ImportRun, Injury, Team
from app.nba import TEAM_ID_OF_NAME, parse_season, season_months, season_of
from app.nicknames import NICKNAMES
from app.schemas import Career, CareerPeriod, CareerTeam, PlayerPage, PlayerSummary, TeamSummary
from app.teams import availabilities

router = APIRouter(prefix="/players", tags=["teams"], responses=documented(401))


def get_careers(request: Request) -> Careers:
    return request.app.state.careers


def _find(db: Session, player_id: str) -> KnownPlayer:
    found = known_players(db, player_id)
    if not found:
        raise ApiError(404, "not_found", "We can't find that player.")
    return found[0]


@router.get("")
def list_players(_user: CurrentUser, db: Db) -> list[PlayerSummary]:
    return [PlayerSummary.model_validate(player) for player in known_players(db)]


@router.get("/{player_id}", responses=documented(404))
async def get_player(
    player_id: str,
    _user: CurrentUser,
    db: Db,
    clock: ClockDep,
    careers: Annotated[Careers, Depends(get_careers)],
) -> PlayerPage:
    await run_in_threadpool(_find, db, player_id)  # before asking ESPN
    async with without_database(db):
        saved = await run_in_threadpool(careers.get, player_id)
    # Read after waiting, so a trade or an injury from just now shows.
    return await run_in_threadpool(_page, db, player_id, saved, clock.now())


def _ended(team: CareerTeam, last_season: int | None, today: date) -> CareerTeam:
    """Not "until now" for a player who has no team. Like ESPN, we write the year in which his last
    season with the team ended, or began if he left while it was going on."""
    season = season_of(today)
    latest = season - 1 if season_months(today) else season

    def end(period: CareerPeriod) -> int:
        last = period.to if period.to is not None else last_season or 0
        return max(period.from_, min(last, latest))  # ESPN too can be a year ahead

    periods = [period.model_copy(update={"to": end(period)}) for period in team.periods]
    return team.model_copy(update={"periods": periods})


def _answer(player: KnownPlayer, career: Career, today: date) -> Career:
    """With what our own lists and the rosters say today, so that a change also counts for a saved
    career."""
    teams = [
        team.model_copy(update={"team_id": TEAM_ID_OF_NAME.get(team.name)}) for team in career.teams
    ]
    if player.roster_status != "on_team":
        seasons = [parse_season(line.season) for line in career.regular_season.seasons]
        last_season = max(seasons, default=None)
        teams = [_ended(team, last_season, today) for team in teams]
    return with_all_stars(player.id, career.model_copy(update={"teams": teams}))


def _page(db: Session, player_id: str, saved: SavedCareer | None, now: datetime) -> PlayerPage:
    report_loaded = db.get(ImportRun, INJURIES) is not None
    player = _find(db, player_id)
    team = availability = None
    if player.team_id is not None:
        team = TeamSummary.model_validate(db.get_one(Team, player.team_id))
        injuries = {player.id: db.get(Injury, player.id)}
        availability = availabilities(db, player.team_id, injuries, report_loaded, now)[player.id]
    return PlayerPage(
        id=player.id,
        name=player.name,
        nicknames=list(NICKNAMES.get(player.id, ())),
        jersey=player.jersey,
        position=player.position,
        roster_status=player.roster_status,
        team=team,
        availability=availability,
        all_time=all_time_places(db, player.id),
        career=_answer(player, saved.career, eastern_date(now)) if saved else None,
        career_updated_at=saved.fetched_at if saved else None,
    )
