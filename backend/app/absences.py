"""How long a player has been out: the games of his team that he has missed.

It comes from what we keep of every finished game (GameDetails). ESPN writes "COACH'S DECISION" for
healthy players on the bench, but now and then also for injured ones. So it only delays the
beginning: games on the bench right after the last one he played, or from the start of the season,
are not missed. The first game in which he neither played nor sat there starts the absence, and from
then on every game counts until he plays. Until an older game is read again for the bench, only who
played in it is known.
"""

from collections.abc import Collection, Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.clock import eastern_date
from app.models import Game, GameDetails, PlayerMove
from app.nba import season_of
from app.schemas import Absence

# We read how a game went soon after its end. Until then it is like one that is still on.
DETAILS_WITHIN = timedelta(days=1)  # after the tip-off
ALWAYS = datetime.min.replace(tzinfo=UTC)


@dataclass(frozen=True)
class _Game:
    tipoff_at: datetime
    date: date
    teams: frozenset[str]
    counts: bool
    played: Collection[str] | None  # null: we don't know
    benched: Collection[str]


@dataclass(frozen=True)
class _Stay:
    """On this team's roster from the first moment until just before the second."""

    team_id: str
    start: datetime
    end: datetime | None

    def has(self, game: _Game) -> bool:
        return (
            self.team_id in game.teams
            and self.start <= game.tipoff_at
            and (self.end is None or game.tipoff_at < self.end)
        )


def _stays(team_id: str, moves: Sequence[PlayerMove]) -> list[_Stay]:
    """Where he was, as far as his moves (the oldest first) lead to the team he is on now."""
    stays: list[_Stay] = []
    team, end = team_id, None
    for move in reversed(moves):
        if move.to_team_id != team or move.found_at is None:
            break
        stays.append(_Stay(team, move.found_at, end))
        team, end = move.from_team_id, move.left_at
    return [*stays, _Stay(team, ALWAYS, end)]


def _absence(player_id: str, stays: list[_Stay], games: list[_Game]) -> Absence | None:
    if not games:
        return None  # before the season, or before the first import

    def is_his(game: _Game) -> bool:
        return any(stay.has(game) for stay in stays)

    last_played = None
    missed: list[_Game] = []
    is_unsure = False
    for game in games:  # the oldest first
        if game.played is not None and player_id in game.played:
            last_played, missed, is_unsure = game, [], False
        elif player_id in game.benched and not is_his(game):
            missed = []  # he was still with a team we didn't know of, and not yet with this one
        elif last_played is not None and game.date == last_played.date:
            pass  # nobody plays twice in an evening: his new team, on the day he left the old one
        elif is_his(game):
            is_unsure |= game.played is None
            if missed or player_id not in game.benched:
                missed.append(game)
    if is_unsure:
        return None  # he may have played in one of them
    # Days and not games: on the day of a trade both of his teams can have played.
    days = {game.date for game in missed if game.counts}
    return Absence(
        games_missed=len(days),
        since=min(days, default=None),
        last_played=last_played and last_played.date,
    )


def absences(
    db: Session, team_id: str, player_ids: Collection[str], now: datetime
) -> dict[str, Absence | None]:
    """For players of this team who are out. The number of queries doesn't depend on theirs."""
    if not player_ids:
        return {}
    moves: dict[str, list[PlayerMove]] = {player_id: [] for player_id in player_ids}
    known_moves = (
        select(PlayerMove)
        .where(PlayerMove.player_id.in_(player_ids), ~PlayerMove.undone)
        .order_by(PlayerMove.left_at, PlayerMove.id)
    )
    for move in db.scalars(known_moves):
        moves[move.player_id].append(move)
    stays = {player_id: _stays(team_id, its) for player_id, its in moves.items()}

    # The games of his teams, and those with him in the box score of a team we don't know of.
    teams = {stay.team_id for its in stays.values() for stay in its}
    player = func.json_each(GameDetails.players).table_valued("key")
    benched = func.json_each(GameDetails.benched).table_valued("value")
    rows = db.execute(
        select(
            Game.tipoff_at,
            Game.date,
            Game.home_team_id,
            Game.away_team_id,
            Game.counts_for_record,
            GameDetails.players,
            GameDetails.benched,
        )
        .outerjoin(GameDetails, GameDetails.game_id == Game.id)
        .where(
            Game.status == "final",
            Game.season == season_of(eastern_date(now)),
            or_(GameDetails.game_id.is_not(None), Game.tipoff_at <= now - DETAILS_WITHIN),
            or_(
                Game.home_team_id.in_(teams),
                Game.away_team_id.in_(teams),
                select(player.c.key).where(player.c.key.in_(player_ids)).exists(),
                select(benched.c.value).where(benched.c.value.in_(player_ids)).exists(),
            ),
        )
        .order_by(Game.tipoff_at, Game.id)
    )
    games = [
        _Game(tipoff_at, day, frozenset((home, away)), counts, played, on_bench or ())
        for tipoff_at, day, home, away, counts, played, on_bench in rows
    ]
    return {player_id: _absence(player_id, stays[player_id], games) for player_id in player_ids}
