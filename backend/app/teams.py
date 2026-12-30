"""The team list and team pages."""

from collections.abc import Mapping
from datetime import date, datetime

from fastapi import APIRouter
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.absences import absences
from app.auth import ClockDep, CurrentUser
from app.clock import eastern_date
from app.database import Db
from app.errors import ApiError, documented
from app.espn.scoreboard import month_name
from app.espn.teams import AVERAGES, INJURIES
from app.games import picks_of, present
from app.models import Game, ImportRun, Injury, RosterPlayer, SeasonAverages, Team
from app.nba import CONFERENCES, regular_months
from app.records import Record, current_records, newest_season, season_so_far
from app.reveal import open_games
from app.schemas import (
    Availability,
    PlayerAverages,
    PlayerRead,
    TeamPage,
    TeamSchedule,
    TeamStanding,
    TeamSummary,
)
from app.standings import places

router = APIRouter(prefix="/teams", tags=["teams"], responses=documented(401))


def next_game_day(db: Session, team_id: str, now: datetime) -> date:
    """The day of the team's next game that hasn't reached its tip-off, or today if we know none."""
    query = (
        select(Game.date)
        .where((Game.home_team_id == team_id) | (Game.away_team_id == team_id), open_games(now))
        .order_by(Game.tipoff_at)
    )
    return db.scalar(query.limit(1)) or eastern_date(now)


def _availability(injury: Injury | None, report_loaded: bool, next_game: date) -> Availability:
    if injury is not None:
        found = Availability.model_validate(injury)
        # ESPN keeps "Out" from the last game, while the next one is still undecided. Worked out
        # here and not in the import, because the next game changes at every tip-off.
        may_play = (
            injury.status == "out"
            and injury.game_time_decision
            and injury.expected_return is not None
            and injury.expected_return <= next_game
        )
        return found.model_copy(update={"status": "questionable"}) if may_play else found
    # Not on the list means healthy, but only if there is a list.
    return Availability(status="available" if report_loaded else "unknown")


def availabilities(
    db: Session,
    team_id: str,
    injuries: Mapping[str, Injury | None],
    report_loaded: bool,
    now: datetime,
) -> dict[str, Availability]:
    """For players of one team, by id."""
    next_game = next_game_day(db, team_id, now)
    found = {
        player_id: _availability(injury, report_loaded, next_game)
        for player_id, injury in injuries.items()
    }
    out = [player_id for player_id, its in found.items() if its.status == "out"]
    for player_id, absence in absences(db, team_id, out, now).items():
        found[player_id] = found[player_id].model_copy(update={"absence": absence})
    return found


def _players(db: Session, team_id: str, report_loaded: bool, now: datetime) -> list[PlayerRead]:
    rows = db.execute(
        select(RosterPlayer, SeasonAverages, Injury)
        .outerjoin(SeasonAverages, SeasonAverages.player_id == RosterPlayer.id)
        .outerjoin(Injury, Injury.player_id == RosterPlayer.id)
        .where(RosterPlayer.team_id == team_id)
        .order_by(SeasonAverages.points.desc().nulls_last(), RosterPlayer.name, RosterPlayer.id)
    ).all()
    injuries = {player.id: injury for player, _, injury in rows}
    found = availabilities(db, team_id, injuries, report_loaded, now)
    return [
        PlayerRead(
            id=player.id,
            name=player.name,
            jersey=player.jersey,
            position=player.position,
            averages=None if averages is None else PlayerAverages.model_validate(averages),
            availability=found[player.id],
        )
        for player, averages, _ in rows
    ]


@router.get("")
def list_teams(_user: CurrentUser, db: Db) -> list[TeamStanding]:
    records, results = season_so_far(db)
    ranks = places(records, results)
    standings = []
    for team in db.scalars(select(Team)):
        record = records.get(team.id, Record())
        standings.append(
            TeamStanding(
                id=team.id,
                abbreviation=team.abbreviation,
                name=team.name,
                conference=CONFERENCES[team.id],
                rank=ranks[team.id],
                wins=record.wins,
                losses=record.losses,
            )
        )
    return sorted(standings, key=lambda team: (team.conference, team.rank, team.name))


def _team_or_404(db: Session, team_id: str) -> Team:
    team = db.get(Team, team_id)
    if team is None:
        raise ApiError(404, "not_found", "We can't find that team.")
    return team


@router.get("/{team_id}", responses=documented(404))
def get_team(team_id: str, _user: CurrentUser, db: Db, clock: ClockDep) -> TeamPage:
    team = _team_or_404(db, team_id)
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
        players=_players(
            db,
            team.id,
            report_loaded=injuries_updated_at is not None,
            now=clock.now(),
        ),
    )


@router.get("/{team_id}/games", responses=documented(404))
def list_team_games(team_id: str, user: CurrentUser, db: Db, clock: ClockDep) -> TeamSchedule:
    team = _team_or_404(db, team_id)
    season = newest_season(db)
    games, is_complete = [], False
    if season is not None:
        months = {month_name(month) for month in regular_months(season)}
        done = db.scalars(select(ImportRun.name).where(ImportRun.name.in_(months)))
        is_complete = set(done) == months
        its_games = select(Game).where(
            Game.season == season, (Game.home_team_id == team.id) | (Game.away_team_id == team.id)
        )
        games = list(db.scalars(its_games.order_by(Game.tipoff_at, Game.id)))
    return TeamSchedule(
        team=TeamSummary.model_validate(team),
        games=present(db, games, picks_of(db, user), clock.now()),
        is_complete=is_complete,
    )
