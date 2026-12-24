"""Each team's season record: from BEFORE a game, and now."""

from collections.abc import Iterable
from dataclasses import dataclass
from fractions import Fraction

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import Game


@dataclass(frozen=True)
class Record:
    wins: int = 0
    losses: int = 0

    @property
    def games(self) -> int:
        return self.wins + self.losses

    @property
    def win_share(self) -> Fraction:
        """Exact, so that 10-5 and 12-6 are equal. 0 before the first game."""
        return Fraction(self.wins, self.games) if self.games else Fraction(0)


def records_before(db: Session, seasons: Iterable[int]) -> dict[tuple[str, str], Record]:
    """The record before every game of these seasons, by (game id, team id)."""
    return _walk(db, seasons)[0]


def current_records(db: Session) -> dict[str, Record]:
    """Every team's record now, by team id, in the newest season we have games of. A team
    without games is missing."""
    season = db.scalar(select(func.max(Game.season)))
    if season is None:
        return {}
    return {team_id: record for (_, team_id), record in _walk(db, [season])[1].items()}


def _walk(
    db: Session, seasons: Iterable[int]
) -> tuple[dict[tuple[str, str], Record], dict[tuple[int, str], Record]]:
    """Records before each game, and at the end, by (season, team id).

    We walk through each season in order and count results. ESPN's record (stored without the
    game itself) replaces our count only when it covers more games, which means that part of the
    history is missing from our database.
    """
    columns = (
        Game.id,
        Game.season,
        Game.counts_for_record,
        Game.winner,
        Game.home_team_id,
        Game.away_team_id,
        Game.espn_home_wins,
        Game.espn_home_losses,
        Game.espn_away_wins,
        Game.espn_away_losses,
    )
    rows = db.execute(
        select(*columns).where(Game.season.in_(set(seasons))).order_by(Game.tipoff_at, Game.id)
    )
    running: dict[tuple[int, str], Record] = {}
    before: dict[tuple[str, str], Record] = {}
    for row in rows:
        sides = (
            ("home", row.home_team_id, row.espn_home_wins, row.espn_home_losses),
            ("away", row.away_team_id, row.espn_away_wins, row.espn_away_losses),
        )
        for side, team_id, espn_wins, espn_losses in sides:
            key = (row.season, team_id)
            record = running.get(key, Record())
            if espn_wins is not None and espn_losses is not None:
                espn = Record(espn_wins, espn_losses)
                if espn.games > record.games:
                    record = espn
            before[row.id, team_id] = record
            if row.counts_for_record and row.winner is not None:
                won = row.winner == side
                record = Record(record.wins + won, record.losses + (not won))
            running[key] = record
    return before, running
