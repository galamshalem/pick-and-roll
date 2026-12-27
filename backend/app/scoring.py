"""Results and points.

Nothing here is saved: points are always worked out from the picks, results and forecasts we
have now. Scoring twice gives the same answer, and a corrected result corrects every point
and streak that depended on it.
"""

from collections.abc import Iterable
from dataclasses import dataclass
from typing import Literal

from app.models import Game, Pick
from app.schemas import PickRecord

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


@dataclass(frozen=True)
class ScoredPick:
    result: Result
    points: Points | None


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
    A subset would give the wrong streaks."""
    scored: dict[str, ScoredPick] = {}
    streak = 0
    for pick in sorted(picks, key=lambda pick: (pick.game.tipoff_at, pick.game.id)):
        result = _result(pick.game, pick.side)
        points: Points | None = None
        if result == "correct":
            streak += 1
            points = Points(
                base=CORRECT_POINTS,
                upset=UPSET_POINTS if _is_upset(pick.game, pick.side) else 0,
                heat_check=HEAT_CHECK_POINTS if streak >= HEAT_CHECK_FROM else 0,
            )
        elif result == "wrong":
            streak = 0
            points = Points()
        elif result == "void":
            points = Points()
        scored[pick.game_id] = ScoredPick(result, points)
    return scored
