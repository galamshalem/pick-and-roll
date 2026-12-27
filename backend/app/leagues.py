"""Friend leagues: invite codes, the table, and friends' picks once a game has started."""

import re
import secrets
from collections import defaultdict
from collections.abc import Iterable
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy import exists, func, or_, select
from sqlalchemy.orm import Session, lazyload

from app.auth import ClockDep, CurrentUser, Db
from app.errors import ApiError, documented
from app.games import game_or_404, has_started
from app.models import Forecast, Game, League, LeagueMember, Pick, User
from app.schemas import (
    JoinLeague,
    LeagueCreate,
    LeaguePick,
    LeagueRead,
    PickRecord,
    StandingRow,
    Standings,
)
from app.scoring import Choice, ScoredPick, score_picks, total_points

router = APIRouter(prefix="/leagues", tags=["leagues"], responses=documented(401))

BOT_NAME = "Sixth Man"  # with a space, so no username can be the same
MOST_MEMBERS = 50
MOST_LEAGUES = 20
CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"  # without 0, O, 1, I and L, which look alike
CODE_LENGTH = 8


def _member_count(db: Session, league_id: int) -> int:
    query = select(func.count()).where(LeagueMember.league_id == league_id)
    return db.scalars(query).one()


def _read(league: League, member_count: int) -> LeagueRead:
    return LeagueRead(
        id=league.id,
        name=league.name,
        invite_code=league.invite_code,
        member_count=member_count,
        created_at=league.created_at,
    )


def my_league(league_id: str, user: CurrentUser, db: Db) -> League:
    """The same answer for a league of others and for one that doesn't exist."""
    # Text, because anything but a possible id is simply not found.
    if re.fullmatch(r"[1-9][0-9]{0,17}", league_id):
        league = db.scalar(
            select(League)
            .join(LeagueMember)
            .where(League.id == int(league_id), LeagueMember.user_id == user.id)
        )
        if league is not None:
            return league
    raise ApiError(404, "not_found", "We can't find that league.")


MyLeague = Annotated[League, Depends(my_league)]


# Create and join


def _lock(db: Session) -> None:
    """Nobody else can write until we commit, so a limit we check still holds when we save."""
    db.connection().exec_driver_sql("BEGIN IMMEDIATE")


def _add_member(db: Session, league: League, user: User, now: datetime) -> None:
    """Call it after _lock."""
    joined = select(func.count()).where(LeagueMember.user_id == user.id)
    if db.scalars(joined).one() >= MOST_LEAGUES:
        message = f"You can be in {MOST_LEAGUES} leagues at most."
        raise ApiError(409, "too_many_leagues", message)
    db.add(LeagueMember(league_id=league.id, user_id=user.id, joined_at=now))


def _new_code() -> str:
    return "".join(secrets.choice(CODE_ALPHABET) for _ in range(CODE_LENGTH))


def _free_code(db: Session) -> str:
    """Call it after _lock, so nobody can take the code before we save it."""
    while True:
        code = _new_code()
        if db.scalar(select(League.id).where(League.invite_code == code)) is None:
            return code


@router.get("")
def list_my_leagues(user: CurrentUser, db: Db) -> list[LeagueRead]:
    count = (
        select(func.count())
        .where(LeagueMember.league_id == League.id)
        .correlate(League)
        .scalar_subquery()
    )
    rows = db.execute(
        select(League, count)
        .where(League.id.in_(select(LeagueMember.league_id).where(LeagueMember.user_id == user.id)))
        .order_by(League.created_at.desc(), League.id.desc())
    )
    return [_read(league, members) for league, members in rows]


@router.post("", status_code=201, responses=documented(409))
def create_league(new: LeagueCreate, user: CurrentUser, db: Db, clock: ClockDep) -> LeagueRead:
    _lock(db)
    now = clock.now()
    league = League(name=new.name, invite_code=_free_code(db), created_at=now)
    db.add(league)
    db.flush()  # gives it an id
    _add_member(db, league, user, now)
    db.commit()
    return _read(league, 1)


@router.post("/join", responses=documented(404, 409))
def join_league(join: JoinLeague, user: CurrentUser, db: Db, clock: ClockDep) -> LeagueRead:
    code = re.sub(r"[\s-]", "", join.invite_code).upper()
    _lock(db)
    league = db.scalar(select(League).where(League.invite_code == code))
    if league is None:
        raise ApiError(404, "not_found", "No league has that code.")
    members = _member_count(db, league.id)
    if db.get(LeagueMember, (league.id, user.id)) is None:
        if members >= MOST_MEMBERS:
            message = f"That league is full: it has {MOST_MEMBERS} people."
            raise ApiError(409, "league_full", message)
        _add_member(db, league, user, clock.now())
        members += 1
    db.commit()
    return _read(league, members)


# The table


def _record(scored: Iterable[ScoredPick]) -> PickRecord:
    """Waiting and void picks are not in it."""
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


def _choices(db: Session, members: list[User]) -> tuple[dict[int, list[Choice]], list[Choice]]:
    """Every pick of every member, by user id, and every pick of the bot.

    Three queries for any number of members, and one of them reads all the games, so everybody is
    scored with the same results.
    """
    by_these_members = Pick.user_id.in_([member.id for member in members])
    picks = db.execute(select(Pick.user_id, Pick.game_id, Pick.side).where(by_these_members)).all()
    games = {
        game.id: game
        for game in db.scalars(
            select(Game)
            .where(
                or_(
                    Game.id.in_(select(Pick.game_id).where(by_these_members)),
                    exists().where(Forecast.game_id == Game.id),
                )
            )
            .options(lazyload(Game.home), lazyload(Game.away))  # not needed for points
        )
    }
    by_member: dict[int, list[Choice]] = defaultdict(list)
    for user_id, game_id, side in picks:
        by_member[user_id].append(Choice(games[game_id], side))
    bot = [Choice(game, game.forecast.side) for game in games.values() if game.forecast]
    return by_member, bot


@router.get("/{league_id}/standings", responses=documented(404))
def get_standings(league: MyLeague, user: CurrentUser, db: Db) -> Standings:
    members = list(
        db.scalars(select(User).join(LeagueMember).where(LeagueMember.league_id == league.id))
    )
    by_member, bot = _choices(db, members)

    def record(choices: list[Choice]) -> PickRecord:
        # All picks are scored, for the streaks. Only then the games from before the league go.
        scored = score_picks(choices)
        return _record(
            scored[choice.game_id]
            for choice in choices
            if choice.game.tipoff_at > league.created_at
        )

    entries = [
        (member.username, False, member.id == user.id, record(by_member[member.id]))
        for member in members
    ]
    entries.append((BOT_NAME, True, False, record(bot)))
    entries.sort(
        key=lambda entry: (
            -entry[3].points,
            entry[3].accuracy is None,
            -(entry[3].accuracy or 0),
            entry[0].lower(),
        )
    )
    points = [entry[3].points for entry in entries]
    return Standings(
        league=_read(league, len(members)),
        rows=[
            StandingRow(
                rank=points.index(record.points) + 1,  # equal points share the first one's place
                username=username,
                is_bot=is_bot,
                is_me=is_me,
                record=record,
            )
            for username, is_bot, is_me, record in entries
        ],
    )


@router.get("/{league_id}/games/{game_id}/picks", responses=documented(404, 409))
def list_league_picks(league: MyLeague, game_id: str, db: Db, clock: ClockDep) -> list[LeaguePick]:
    game = game_or_404(db, game_id)
    if not has_started(game, clock.now()):
        # Says nothing about who picked.
        raise ApiError(409, "not_started", "Friends' picks appear when the game starts.")
    rows = db.execute(
        select(User.username, Pick.side)
        .join(Pick, Pick.user_id == User.id)
        .join(LeagueMember, LeagueMember.user_id == User.id)
        .where(Pick.game_id == game.id, LeagueMember.league_id == league.id)
        .order_by(User.username)  # ignores case, like the column
    )
    return [LeaguePick(username=username, side=side) for username, side in rows]
