"""Places in the top ten of all time: the fixed lists of leaders.py, with the newest totals of the
players who still play. Those come from ESPN once a day (refresh.py) and with every visit that
fetches a career (careers.py), and stay in the database when a player leaves the league.
"""

import logging
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import lock_for_writing
from app.espn.client import EspnClient, UnusableAnswer
from app.espn.players import REGULAR_SEASON, LeaderTotals, parse_leader_totals
from app.espn.saving import run_import
from app.leaders import AS_OF, LEADERS
from app.models import PlayerTotals
from app.schemas import AllTimePlace

logger = logging.getLogger(__name__)

LAST_PLACE = 10
TRACKED = frozenset(
    player_id for leaders in LEADERS.values() for _, _, player_id in leaders if player_id
)

# A total goes down only when ESPN corrects a game or two.
MOST_CORRECTED = 25
# More than anybody makes in a day, on average over a few. Above it, it's not his total.
MOST_PER_DAY = {"three_pointers": 15, "points": 60, "rebounds": 30, "assists": 25}
SPARE_DAYS = 3  # for a record game, and for games that the older total didn't have yet


def _known(row: PlayerTotals | None, player_id: str) -> dict[str, tuple[int, datetime]]:
    """His newest total of each stat, and when it was true. A renewed list replaces older totals."""
    known = {
        stat: (total, AS_OF)
        for stat, leaders in LEADERS.items()
        for _, total, leader_id in leaders
        if leader_id == player_id
    }
    if row is not None:
        for stat in LEADERS:
            if stat not in known or row.read_at >= AS_OF:
                known[stat] = (getattr(row, stat), row.read_at)
    return known


def save_totals(db: Session, player_id: str, totals: LeaderTotals, now: datetime) -> int:
    """All four or, if one of them can't be right, none. ESPN's answer doesn't say whose it is, so
    another player's, the playoffs' or a single season's shows only in the numbers."""
    lock_for_writing(db)  # a visit and the daily reading may save at the same time
    row = db.get(PlayerTotals, player_id)
    for stat, (known, since) in _known(row, player_id).items():
        days = max(0, (now - since) // timedelta(days=1)) + SPARE_DAYS
        most = known + days * MOST_PER_DAY[stat]
        if not known - MOST_CORRECTED <= totals[stat] <= most:
            raise UnusableAnswer(
                f"ESPN's {stat} of player {player_id} can't be right: {totals[stat]} after {known}"
            )
    db.merge(PlayerTotals(player_id=player_id, read_at=now, **totals))
    db.flush()
    return 1


def import_totals(db: Session, client: EspnClient, player_id: str, now: datetime) -> int:
    return run_import(
        db,
        lambda: client.player_stats(player_id, REGULAR_SEASON),
        lambda payload: save_totals(db, player_id, parse_leader_totals(player_id, payload), now),
    )


def all_time_places(db: Session, player_id: str) -> list[AllTimePlace]:
    """The best place first, then in the order of LEADERS. Equal totals share a place."""
    if player_id not in TRACKED:
        return []
    rows = {row.player_id: row for row in db.scalars(select(PlayerTotals))}
    known = {leader_id: _known(rows.get(leader_id), leader_id) for leader_id in TRACKED}
    places = []
    for stat, leaders in LEADERS.items():
        if all(leader_id != player_id for _, _, leader_id in leaders):
            continue
        his = known[player_id][stat][0]
        others = (known[other][stat][0] if other else total for _, total, other in leaders)
        rank = 1 + sum(total > his for total in others)
        if rank <= LAST_PLACE:
            places.append(AllTimePlace(stat=stat, rank=rank, total=his))
    return sorted(places, key=lambda place: place.rank)
