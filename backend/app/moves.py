"""Finds trades by comparing each team's new roster with the one we had. No news, and no guesses:

- A player who was on one team's roster and is now on another's has moved, directly or after at most
  a day on none. The rosters are read one after the other, so either team can come first.
- A move counts as a trade unless the league's list of transactions says that the player was waived,
  claimed or signed. ESPN's list is often a day late, so its silence means nothing. But if one of
  the two rosters hadn't been read for a day, for example because the app was off, anything can have
  happened meanwhile, and then the list must confirm the trade.
- From July to September many players are released and signed within a day, so then the list must
  confirm every trade.
- Moves that are found within two hours and share a team are one trade.
- A trade is made once it is whole: the rosters of all its teams, and the list, were read after it
  began. What is found later joins it as a new version, and that is news again for everyone.
- A player who is back within two days never moved, and isn't shown. But ESPN's rosters can be old
  for one reading, so for two more days we remember the trade the player was in. If the player
  makes the same move again, it is still that trade, in the same version.

`record_moves` and `judge` are called while a roster or the list is being saved, in the same
transaction. The routes are in trades.py.
"""

import re
import unicodedata
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import datetime, timedelta

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.clock import eastern_date
from app.espn.saving import TRANSACTIONS, holds_sample_data, roster_name
from app.models import ImportRun, PlayerMove, RosterPlayer, Trade
from app.nba import TEAM_IDS

REGULAR = timedelta(days=1)
SUMMER = (7, 8, 9)
SAME_ROUND = timedelta(hours=2)
# The other rosters and the list usually come within an hour. Nothing waits longer for them.
LONGEST_WAIT = timedelta(hours=2)
UNDONE_WITHIN = timedelta(days=2)
LIST_CAN_DIFFER = timedelta(days=3)  # between a transaction's day and what the rosters show
FORGET_AFTER = timedelta(days=8)


@dataclass(frozen=True)
class Player:
    id: str
    name: str
    position: str | None


# Reading rosters


def _runs(db: Session) -> dict[str, datetime]:
    return {run.name: run.succeeded_at for run in db.scalars(select(ImportRun))}


def record_moves(db: Session, team_id: str, players: Iterable[Player], now: datetime) -> None:
    """Compare a new roster with the saved ones. Call it before the new one is saved."""
    if holds_sample_data(db):
        return
    incoming = {player.id: player for player in players}
    saved = db.scalars(
        select(RosterPlayer).where(
            (RosterPlayer.team_id == team_id) | RosterPlayer.id.in_(incoming)
        )
    )
    before = {player.id: player for player in saved}
    runs = _runs(db)
    last_read = runs.get(roster_name(team_id))
    away = {
        move.player_id: move
        for move in db.scalars(select(PlayerMove).where(PlayerMove.to_team_id.is_(None)))
    }

    for player_id in incoming:
        old, left = before.get(player_id), away.get(player_id)
        if old is not None and old.team_id == team_id:
            continue
        if last_read is None or (left is not None and left.from_team_id == team_id):
            # The first roster we ever read of this team tells nothing, and the other one came back.
            if left is not None:
                db.delete(left)
            continue
        if old is not None:  # still on the other team's roster, which we read later
            last_seen = runs.get(roster_name(old.team_id), now)
            left = PlayerMove(
                player_id=player_id,
                name=old.name,
                position=old.position,
                from_team_id=old.team_id,
                last_seen_at=last_seen,
                left_at=now,
            )
        if left is None:
            continue  # from outside the league
        if _is_back_and_forth(db, left, team_id, now):
            if old is None:
                db.delete(left)
            continue
        left.to_team_id = team_id
        left.found_at = left.changed_at = now
        left.regular = (
            now - last_read <= REGULAR
            and left.left_at - left.last_seen_at <= REGULAR
            and now - left.left_at <= REGULAR
            and eastern_date(left.left_at).month not in SUMMER
            and eastern_date(now).month not in SUMMER
        )
        db.add(left)

    if last_read is not None:
        for player_id, old in before.items():
            if old.team_id == team_id and player_id not in incoming:
                db.add(
                    PlayerMove(
                        player_id=player_id,
                        name=old.name,
                        position=old.position,
                        from_team_id=team_id,
                        last_seen_at=last_read,
                        left_at=now,
                    )
                )
    db.flush()


def _is_back_and_forth(db: Session, new: PlayerMove, to_team: str, now: datetime) -> bool:
    """Whether this only takes back a move of the last days, or repeats one that was taken back.
    ESPN's rosters are sometimes old for one reading. Then the player stays in the same trade."""
    recent = db.scalars(
        select(PlayerMove).where(
            PlayerMove.player_id == new.player_id,
            PlayerMove.to_team_id.is_not(None),
            PlayerMove.changed_at >= now - UNDONE_WITHIN,
        )
    )
    for move in recent:
        way = (new.from_team_id, to_team)
        if way == (
            (move.from_team_id, move.to_team_id)
            if move.undone
            else (move.to_team_id, move.from_team_id)
        ):
            break
    else:
        return False
    if move.trade_id is None:  # nobody has seen it
        db.delete(move)
        return True
    move.undone = not move.undone
    move.changed_at = now
    trade = db.get_one(Trade, move.trade_id)
    trade.unsettled_since = min(trade.unsettled_since or now, new.left_at)
    return True


# Reading the list of transactions


@dataclass(frozen=True)
class Transaction:
    """What one team did on one day, in ESPN's words. Never saved."""

    team_id: str
    at: datetime
    text: str


@dataclass(frozen=True)
class _Verdict:
    is_trade: bool
    with_draft_picks: bool = False
    with_cash: bool = False


_VERBS = (
    "Acquired|Activated|Agreed|Announced|Assigned|Claimed|Converted|Declined|Exercised|Fired|"
    "Guaranteed|Hired|Named|Placed|Promoted|Re-signed|Recalled|Received|Released|Sent|Signed|"
    "Suspended|Traded|Transferred|Waived"
)
# A period also ends "Jr." and "Gs.", so only one before a known verb ends an action.
_NEXT_ACTION = re.compile(rf"(?<=[.;])\s+(?=(?:{_VERBS})\b)")
_GIVEN = re.compile(r"\b(?:in exchange for|for|that sent)\b")
_SUFFIXES = {"jr", "sr", "ii", "iii", "iv", "v"}


def _plain(text: str) -> str:
    """Only words that are written the same everywhere: no accents, capitals, dots or "Jr."."""
    letters = unicodedata.normalize("NFKD", text).casefold()
    letters = "".join(letter for letter in letters if not unicodedata.combining(letter))
    words = re.sub(r"[^a-z0-9 ]", " ", re.sub(r"[.'’`]", "", letters)).split()
    return f" {' '.join(word for word in words if word not in _SUFFIXES)} "


def _read_action(action: str, name: str, move: PlayerMove, team_id: str) -> _Verdict | None:
    """What one action of one of the two teams says about this move."""
    if name not in _plain(action):
        return None
    verb = action.split(maxsplit=1)[0].lower()
    is_old_team = team_id == move.from_team_id
    if verb in ("acquired", "traded"):
        gained, *given = _GIVEN.split(action, maxsplit=1)
        if verb == "traded":
            is_this_move = is_old_team and name in _plain(gained)
        elif is_old_team:
            is_this_move = any(name in _plain(part) for part in given)
        else:
            is_this_move = name in _plain(gained)
        if not is_this_move:
            return None
        words = _plain(action)
        has_picks = re.search(r" (draft|picks?) ", words) is not None
        return _Verdict(True, has_picks, " cash " in words)
    if verb in ("waived", "released") if is_old_team else verb in ("signed", "claimed"):
        return _Verdict(False)
    return None


def _verdict(move: PlayerMove, transactions: Iterable[Transaction]) -> _Verdict | None:
    name = _plain(move.name)
    if not name.strip():
        return None
    first, last = move.last_seen_at - LIST_CAN_DIFFER, move.found_at + LIST_CAN_DIFFER
    found = [
        verdict
        for transaction in transactions
        if transaction.team_id in (move.from_team_id, move.to_team_id)
        and first <= transaction.at <= last
        for action in _NEXT_ACTION.split(transaction.text.strip())
        if (verdict := _read_action(action, name, move, transaction.team_id))
    ]
    trades = [verdict for verdict in found if verdict.is_trade]
    if trades:
        return _Verdict(
            True,
            any(verdict.with_draft_picks for verdict in trades),
            any(verdict.with_cash for verdict in trades),
        )
    return found[0] if found else None


def judge(db: Session, transactions: list[Transaction]) -> None:
    """Write down what the list says about the moves we found."""
    for move in db.scalars(select(PlayerMove).where(PlayerMove.to_team_id.is_not(None))):
        verdict = _verdict(move, transactions)
        if verdict is not None:  # what an older list said stays
            move.confirmed = verdict.is_trade
            move.with_draft_picks = verdict.with_draft_picks
            move.with_cash = verdict.with_cash
    db.flush()


# Making trades


class _Group:
    def __init__(self, moves: list[PlayerMove]) -> None:
        self.moves = moves

    @property
    def teams(self) -> set[str]:
        return {team for move in self.moves for team in (move.from_team_id, move.to_team_id)}

    @property
    def new(self) -> list[PlayerMove]:
        return [move for move in self.moves if move.trade_id is None]

    def belongs(self, move: PlayerMove) -> bool:
        began = min(other.left_at for other in self.moves)
        return bool({move.from_team_id, move.to_team_id} & self.teams) and (
            abs(move.left_at - began) <= SAME_ROUND
        )


def settle(db: Session, now: datetime) -> None:
    """Make trades of the moves that are known well enough. Call it after every import."""
    old = now - FORGET_AFTER
    db.execute(
        delete(PlayerMove).where(
            (PlayerMove.trade_id.is_(None) & (PlayerMove.left_at < old))
            | (PlayerMove.undone & (PlayerMove.changed_at < now - UNDONE_WITHIN))
        )
    )
    moves = list(db.scalars(select(PlayerMove).order_by(PlayerMove.left_at, PlayerMove.id)))
    away = [move for move in moves if move.to_team_id is None]
    in_trades: dict[int, list[PlayerMove]] = {}
    loose = []
    for move in moves:
        if move.to_team_id is None:
            continue
        if move.confirmed is False:
            move.trade_id = None
            if move.undone:
                db.delete(move)
        elif move.trade_id is not None:
            in_trades.setdefault(move.trade_id, []).append(move)
        elif move.confirmed or move.regular:
            loose.append(move)

    groups = [_Group(its) for its in in_trades.values()]
    for move in loose:
        near = [group for group in groups if group.belongs(move)]
        groups = [group for group in groups if group not in near]
        groups.append(_Group([*(other for group in near for other in group.moves), move]))

    runs = _runs(db)
    never = datetime.min.replace(tzinfo=now.tzinfo)
    for trade in db.scalars(select(Trade).where(Trade.unsettled_since.is_not(None))):
        teams = _Group(in_trades[trade.id]).teams if trade.id in in_trades else set()
        if all(runs.get(roster_name(team), never) >= trade.unsettled_since for team in teams):
            trade.unsettled_since = None
    for group in groups:
        if group.new and _is_whole(group, away, runs, now):
            _save_trade(db, group)
    db.flush()
    used = select(PlayerMove.trade_id).where(PlayerMove.trade_id.is_not(None))
    db.execute(delete(Trade).where(Trade.id.not_in(used)))


def _is_whole(
    group: _Group, away: list[PlayerMove], runs: Mapping[str, datetime], now: datetime
) -> bool:
    never = datetime.min.replace(tzinfo=now.tzinfo)
    read = {team: runs.get(roster_name(team), never) for team in TEAM_IDS}
    began = min(move.left_at for move in group.new)
    if any(read[team] < began for team in group.teams):
        return False
    list_read = runs.get(TRANSACTIONS, never)
    if any(
        move.confirmed is None and list_read < move.found_at and now < move.found_at + LONGEST_WAIT
        for move in group.new
    ):
        return False
    # Someone else left one of these teams at the same time, and may still turn up at a third.
    return not any(
        move.from_team_id in group.teams
        and abs(move.left_at - began) <= SAME_ROUND
        and min(read.values()) < move.left_at
        and now < move.left_at + LONGEST_WAIT
        for move in away
    )


def _save_trade(db: Session, group: _Group) -> None:
    known = sorted({move.trade_id for move in group.moves if move.trade_id is not None})
    if known:
        trade_id = known[0]
        db.get_one(Trade, trade_id).version += 1  # there is more in it than what they saw
    else:
        trade = Trade(found_at=min(move.left_at for move in group.moves))
        db.add(trade)
        db.flush()
        trade_id = trade.id
    for move in group.moves:
        move.trade_id = trade_id
