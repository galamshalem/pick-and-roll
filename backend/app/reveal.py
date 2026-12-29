"""When a game closes. The one place that decides it: rule 5 in PLAN.md."""

from datetime import datetime

from sqlalchemy import ColumnElement, and_, or_

from app.models import Game


def is_revealed(game: Game, now: datetime) -> bool:
    """Whether the game has reached its tip-off, so everybody may see the answers.

    `game.revealed` remembers it when the time or status changes afterwards. A game that was
    postponed or cancelled before its tip-off is not revealed, also when that time has passed.
    """
    if game.revealed or game.status in ("live", "final"):
        return True
    # Our copy can be a little behind the real game.
    return game.status == "scheduled" and now >= game.tipoff_at


def is_open(game: Game, now: datetime) -> bool:
    """Whether a pick can still be locked. A game postponed before its tip-off opens again once it
    has a new date."""
    return game.status == "scheduled" and not is_revealed(game, now)


# The same rules for queries.


def revealed_games(now: datetime) -> ColumnElement[bool]:
    return or_(
        Game.revealed,
        Game.status.in_(("live", "final")),
        and_(Game.status == "scheduled", Game.tipoff_at <= now),
    )


def open_games(now: datetime) -> ColumnElement[bool]:
    return and_(Game.status == "scheduled", ~revealed_games(now))
