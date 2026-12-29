"""The team list and team pages."""

from fastapi import APIRouter
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import CurrentUser
from app.database import Db
from app.errors import ApiError, documented
from app.espn.teams import AVERAGES, INJURIES
from app.models import ImportRun, Injury, RosterPlayer, SeasonAverages, Team
from app.nba import CONFERENCES
from app.records import Record, current_records
from app.schemas import (
    Availability,
    PlayerAverages,
    PlayerRead,
    TeamPage,
    TeamStanding,
    TeamSummary,
)

router = APIRouter(prefix="/teams", tags=["teams"], responses=documented(401))


def availability(injury: Injury | None, report_loaded: bool) -> Availability:
    if injury is not None:
        return Availability.model_validate(injury)
    # Not on the list means healthy, but only if there is a list.
    return Availability(status="available" if report_loaded else "unknown")


def _players(db: Session, team_id: str, report_loaded: bool) -> list[PlayerRead]:
    rows = db.execute(
        select(RosterPlayer, SeasonAverages, Injury)
        .outerjoin(SeasonAverages, SeasonAverages.player_id == RosterPlayer.id)
        .outerjoin(Injury, Injury.player_id == RosterPlayer.id)
        .where(RosterPlayer.team_id == team_id)
        .order_by(SeasonAverages.points.desc().nulls_last(), RosterPlayer.name, RosterPlayer.id)
    )
    return [
        PlayerRead(
            id=player.id,
            name=player.name,
            jersey=player.jersey,
            position=player.position,
            averages=None if averages is None else PlayerAverages.model_validate(averages),
            availability=availability(injury, report_loaded),
        )
        for player, averages, injury in rows
    ]


@router.get("")
def list_teams(_user: CurrentUser, db: Db) -> list[TeamStanding]:
    records = current_records(db)
    standings = []
    for team in db.scalars(select(Team)):
        conference = CONFERENCES[team.id]
        record = records.get(team.id, Record())
        better = sum(
            other.win_share > record.win_share
            for other_id, other in records.items()
            if CONFERENCES[other_id] == conference
        )
        standings.append(
            TeamStanding(
                id=team.id,
                abbreviation=team.abbreviation,
                name=team.name,
                conference=conference,
                rank=better + 1,  # equal teams share a place, and the next place is skipped
                wins=record.wins,
                losses=record.losses,
            )
        )
    return sorted(standings, key=lambda team: (team.conference, team.rank, team.name))


@router.get("/{team_id}", responses=documented(404))
def get_team(team_id: str, _user: CurrentUser, db: Db) -> TeamPage:
    team = db.get(Team, team_id)
    if team is None:
        raise ApiError(404, "not_found", "We can't find that team.")
    # Read before the players: if the first report arrives in between, "unknown" is still true.
    updated = {run.name: run.succeeded_at for run in db.scalars(select(ImportRun))}
    injuries_updated_at = updated.get(INJURIES)
    record = current_records(db).get(team.id, Record())
    return TeamPage(
        team=TeamSummary.model_validate(team),
        wins=record.wins,
        losses=record.losses,
        stats_updated_at=updated.get(AVERAGES),
        injuries_updated_at=injuries_updated_at,
        players=_players(db, team.id, report_loaded=injuries_updated_at is not None),
    )
