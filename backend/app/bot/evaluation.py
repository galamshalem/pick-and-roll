"""How good forecasts are, compared with simple baselines. The rules are in docs/spiral.md."""

from collections.abc import Sequence
from dataclasses import dataclass
from itertools import groupby

from app.bot.model import Forecast, Game


@dataclass(frozen=True)
class Evaluation:
    games: int
    accuracy: float
    brier_score: float
    always_home_accuracy: float
    better_record_accuracy: float
    home_rate_brier_score: float


def home_win_rate(games: Sequence[Game]) -> float:
    counted = [game for game in games if game.counts]
    return sum(bool(game.home_won) for game in counted) / len(counted)


def better_record_picks_home(games: Sequence[Game]) -> list[bool]:
    """For each game of one season, whether the home team's record was as good or better.

    Records are win percentages from counted games on earlier dates. A team that hasn't played
    is at 50%. Equal records pick the home team.
    """
    record: dict[str, tuple[int, int]] = {}
    picks = []

    def percentage(team: str) -> float:
        wins, played = record.get(team, (0, 0))
        return wins / played if played else 0.5

    for _, group in groupby(games, key=lambda game: game.date):
        todays = list(group)
        picks += [percentage(game.home) >= percentage(game.away) for game in todays]
        for game in todays:
            if game.counts:
                for team, won in ((game.home, game.home_won), (game.away, not game.home_won)):
                    wins, played = record.get(team, (0, 0))
                    record[team] = (wins + bool(won), played + 1)
    return picks


def evaluate(games: Sequence[Game], forecasts: Sequence[Forecast], home_rate: float) -> Evaluation:
    """Score one season. Games that don't count in the standings are left out."""
    if len({game.season for game in games}) != 1:
        raise ValueError("Evaluate one season at a time")
    by_record = better_record_picks_home(games)
    scored = [
        (bool(game.home_won), forecast.home_win_probability, record_home)
        for game, forecast, record_home in zip(games, forecasts, by_record, strict=True)
        if game.counts
    ]
    count = len(scored)
    return Evaluation(
        games=count,
        accuracy=sum((chance >= 0.5) == won for won, chance, _ in scored) / count,
        brier_score=sum((chance - won) ** 2 for won, chance, _ in scored) / count,
        always_home_accuracy=sum(won for won, _, _ in scored) / count,
        better_record_accuracy=sum(pick == won for won, _, pick in scored) / count,
        home_rate_brier_score=sum((home_rate - won) ** 2 for won, _, _ in scored) / count,
    )
