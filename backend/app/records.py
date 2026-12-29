"""Each team's season record: from BEFORE a game, and now."""

from collections.abc import Iterable
from dataclasses import dataclass
from fractions import Fraction
from typing import Any

from sqlalchemy import Row, func, select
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


@dataclass(frozen=True)
class Result:
    """A finished game that counts."""

    winner: str  # team ids
    loser: str
    margin: int | None  # None if we don't know the score


def records_before(db: Session, seasons: Iterable[int]) -> dict[tuple[str, str], Record]:
    """The record before every game of these seasons, by (game id, team id)."""
    return _walk(_games(db, seasons))[0]


def current_records(db: Session) -> dict[str, Record]:
    """Every team's record now, by team id, in the newest season we have games of. A team
    without games is missing."""
    return season_so_far(db)[0]


def newest_season(db: Session) -> int | None:
    return db.scalar(select(func.max(Game.season)))


def season_so_far(db: Session) -> tuple[dict[str, Record], list[Result]]:
    """The current records, and the results we have, both from the same moment. The results don't
    always add up to the records: see _walk."""
    season = newest_season(db)
    if season is None:
        return {}, []
    games = _games(db, [season])
    records = {team_id: record for (_, team_id), record in _walk(games)[1].items()}
    return records, [_result(row) for row in games if row.counts_for_record and row.winner]


def _result(row: Row[Any]) -> Result:
    teams = (row.home_team_id, row.away_team_id)
    winner, loser = teams if row.winner == "home" else teams[::-1]
    margin = None
    if row.home_score is not None and row.away_score is not None:
        margin = (row.home_score - row.away_score) * (1 if row.winner == "home" else -1)
    return Result(winner, loser, margin)


def _walk(
    rows: Iterable[Row[Any]],
) -> tuple[dict[tuple[str, str], Record], dict[tuple[int, str], Record]]:
    """Records before each game, and at the end, by (season, team id).

    We walk through each season in order and count results. ESPN's record (stored without the
    game itself) replaces our count only when it covers more games, which means that part of the
    history is missing from our database.
    """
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


def _games(db: Session, seasons: Iterable[int]) -> list[Row[Any]]:
    columns = (
        Game.id,
        Game.season,
        Game.counts_for_record,
        Game.winner,
        Game.home_team_id,
        Game.away_team_id,
        Game.home_score,
        Game.away_score,
        Game.espn_home_wins,
        Game.espn_home_losses,
        Game.espn_away_wins,
        Game.espn_away_losses,
    )
    query = select(*columns).where(Game.season.in_(set(seasons)))
    return list(db.execute(query.order_by(Game.tipoff_at, Game.id)))
