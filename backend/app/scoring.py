"""Results and points.

Nothing here is saved: points are always worked out from the picks, results and forecasts we
have now. Scoring twice gives the same answer, and a corrected result corrects every point
and streak that depended on it.
"""

from collections.abc import Iterable
from dataclasses import dataclass
from functools import cache
from typing import Literal, NamedTuple

from app.models import Game, Pick
from app.schemas import PickRecord, PointSource, PointSources

CORRECT_POINTS = 10
UPSET_POINTS = 5
UPSET_BELOW = 0.40
HEAT_CHECK_POINTS = 2
HEAT_CHECK_FROM = 3

Result = Literal["pending", "correct", "wrong", "void"]


@dataclass(frozen=True)
class Points:
    base: int = 0
    upset: int = 0
    heat_check: int = 0

    @property
    def total(self) -> int:
        return self.base + self.upset + self.heat_check


NO_POINTS = Points()


@cache  # there are only four
def _earned(is_upset: bool, is_heat_check: bool) -> Points:
    """What a correct pick gives."""
    return Points(
        base=CORRECT_POINTS,
        upset=UPSET_POINTS if is_upset else 0,
        heat_check=HEAT_CHECK_POINTS if is_heat_check else 0,
    )


class ScoredPick(NamedTuple):  # a table makes thousands of these
    result: Result
    # All three are None while the result is pending.
    points: Points | None
    streak: int | None  # correct picks in a row, this one included
    points_after: int | None  # the total after this pick


@dataclass(frozen=True, slots=True)
class Choice:
    """A pick without its database row, for the bot and for scoring many people at once."""

    game: Game
    side: str

    @property
    def game_id(self) -> str:
        return self.game.id


def _result(game: Game, side: str) -> Result:
    if game.status == "cancelled":
        return "void"
    if game.status != "final":
        return "pending"
    return "correct" if game.winner == side else "wrong"


def _is_upset(game: Game, side: str) -> bool:
    """Whether the bot gave this side less than a 40% chance."""
    if game.forecast is None:
        return False
    home = game.forecast.home_win_probability
    # For the away side, compare with 60% rather than computing 1 - home, which can round.
    return home < UPSET_BELOW if side == "home" else home > 1 - UPSET_BELOW


def total_points(scored: Iterable[ScoredPick]) -> int:
    return sum(pick.points.total for pick in scored if pick.points is not None)


def point_sources(scored: Iterable[ScoredPick]) -> PointSources:
    """What the total is made of."""
    points = [pick.points for pick in scored if pick.points is not None]

    def source(amounts: list[int]) -> PointSource:
        return PointSource(count=sum(amount > 0 for amount in amounts), points=sum(amounts))

    return PointSources(
        correct_picks=source([earned.base for earned in points]),
        upsets=source([earned.upset for earned in points]),
        heat_checks=source([earned.heat_check for earned in points]),
    )


def pick_record(scored: Iterable[ScoredPick]) -> PickRecord:
    """Finished picks only: waiting and void ones are not in it."""
    scored = list(scored)
    results = [pick.result for pick in scored]
    correct, wrong = results.count("correct"), results.count("wrong")
    finished = correct + wrong
    return PickRecord(
        correct=correct,
        wrong=wrong,
        points=total_points(scored),
        accuracy=correct / finished if finished else None,
    )


def score_picks(picks: Iterable[Pick | Choice]) -> dict[str, ScoredPick]:
    """Score ALL of one user's picks, by game id and in the order of tip-off.
    A subset would give the wrong streaks and totals."""
    scored: dict[str, ScoredPick] = {}
    streak = total = 0
    for pick in sorted(picks, key=lambda pick: (pick.game.tipoff_at, pick.game.id)):
        result = _result(pick.game, pick.side)
        if result == "pending":
            scored[pick.game_id] = ScoredPick(result, None, None, None)
            continue
        points = NO_POINTS
        if result == "correct":
            streak += 1
            points = _earned(_is_upset(pick.game, pick.side), streak >= HEAT_CHECK_FROM)
        elif result == "wrong":
            streak = 0
        total += points.total
        scored[pick.game_id] = ScoredPick(result, points, streak, total)
    return scored
