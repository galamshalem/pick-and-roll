"""Friend leagues: invite codes, the table, and friends' picks once a game has started."""

import re
import secrets
from collections import defaultdict
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Request, Response
from fastapi.concurrency import run_in_threadpool
from sqlalchemy import delete, exists, func, or_, select
from sqlalchemy.dialects.sqlite import insert
from sqlalchemy.orm import Session, lazyload

from app.auth import ClockDep, CurrentUser
from app.database import Db, without_database
from app.errors import ApiError, documented
from app.games import game_or_404
from app.limits import LEAGUE_CODE, AttemptsDep
from app.models import Forecast, Game, League, LeagueMember, LeaguePicture, Pick, User
from app.pictures import read_picture
from app.reveal import is_revealed
from app.schemas import (
    JoinLeague,
    LeagueName,
    LeaguePick,
    LeagueRead,
    PickRecord,
    StandingRow,
    Standings,
)
from app.scoring import Choice, pick_record, score_picks

router = APIRouter(prefix="/leagues", tags=["leagues"], responses=documented(401))

BOT_NAME = "Sixth Man"  # with a space, so no username can be the same
MOST_MEMBERS = 20
MOST_LEAGUES = 20
CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"  # without 0, O, 1, I and L, which look alike
CODE_LENGTH = 8


def _member_ids(db: Session, league_id: int) -> list[int]:
    """Who has been in the league longest comes first, and manages it."""
    return list(
        db.scalars(
            select(LeagueMember.user_id)
            .where(LeagueMember.league_id == league_id)
            .order_by(LeagueMember.joined_at, LeagueMember.user_id)
        )
    )


def _read(
    league: League, member_count: int, is_manager: bool, picture_version: str | None
) -> LeagueRead:
    picture = f"/api/leagues/{league.id}/picture?v={picture_version}"
    return LeagueRead(
        id=league.id,
        name=league.name,
        invite_code=league.invite_code,
        member_count=member_count,
        is_manager=is_manager,
        created_at=league.created_at,
        picture_url=picture if picture_version else None,
    )


def _picture_version(db: Session, league_id: int) -> str | None:
    return db.scalar(select(LeaguePicture.version).where(LeaguePicture.league_id == league_id))


def _read_as(db: Session, league: League, user: User) -> LeagueRead:
    member_ids = _member_ids(db, league.id)
    version = _picture_version(db, league.id)
    return _read(league, len(member_ids), member_ids[0] == user.id, version)


def _not_found() -> ApiError:
    """The same answer for a league of others and for one that doesn't exist."""
    return ApiError(404, "not_found", "We can't find that league.")


def my_league(league_id: str, user: CurrentUser, db: Db) -> League:
    # Text, because anything but a possible id is simply not found.
    if re.fullmatch(r"[1-9][0-9]{0,17}", league_id):
        league = db.scalar(
            select(League)
            .join(LeagueMember)
            .where(League.id == int(league_id), LeagueMember.user_id == user.id)
        )
        if league is not None:
            return league
    raise _not_found()


# Only for reading. A change must call my_league itself, after _lock.
MyLeague = Annotated[League, Depends(my_league)]


# Create, join, rename, leave and delete


def _lock(db: Session) -> None:
    """Nobody else can write until we commit, so what we check still holds when we save."""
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
    members = select(LeagueMember).where(LeagueMember.league_id == League.id).correlate(League)
    count = members.with_only_columns(func.count()).scalar_subquery()
    manager_id = (  # as in _member_ids
        members.with_only_columns(LeagueMember.user_id)
        .order_by(LeagueMember.joined_at, LeagueMember.user_id)
        .limit(1)
        .scalar_subquery()
    )
    version = (
        select(LeaguePicture.version)
        .where(LeaguePicture.league_id == League.id)
        .correlate(League)
        .scalar_subquery()
    )
    rows = db.execute(
        select(League, count, manager_id == user.id, version)
        .where(League.id.in_(select(LeagueMember.league_id).where(LeagueMember.user_id == user.id)))
        .order_by(League.created_at.desc(), League.id.desc())
    )
    return [_read(*row) for row in rows]


@router.post("", status_code=201, responses=documented(409))
def create_league(new: LeagueName, user: CurrentUser, db: Db, clock: ClockDep) -> LeagueRead:
    _lock(db)
    now = clock.now()
    league = League(name=new.name, invite_code=_free_code(db), created_at=now)
    db.add(league)
    db.flush()  # gives it an id
    _add_member(db, league, user, now)
    db.commit()
    return _read(league, 1, is_manager=True, picture_version=None)


@router.post("/join", responses=documented(404, 409, 429))
def join_league(
    join: JoinLeague, user: CurrentUser, db: Db, clock: ClockDep, attempts: AttemptsDep
) -> LeagueRead:
    code = re.sub(r"[\s-]", "", join.invite_code).upper()
    with attempts.attempt((LEAGUE_CODE, str(user.id))) as attempt:
        _lock(db)
        league = db.scalar(select(League).where(League.invite_code == code))
        if league is None:
            attempt.counts = True
            raise ApiError(404, "not_found", "No league has that code.")
    member_ids = _member_ids(db, league.id)
    if user.id not in member_ids:
        if len(member_ids) >= MOST_MEMBERS:
            message = f"That league is full: it has {MOST_MEMBERS} people."
            raise ApiError(409, "league_full", message)
        _add_member(db, league, user, clock.now())
        db.flush()
    result = _read_as(db, league, user)
    db.commit()
    return result


def _managed_league(league_id: str, user: User, db: Session) -> League:
    """Call it after _lock."""
    league = my_league(league_id, user, db)
    if _member_ids(db, league.id)[0] != user.id:
        message = "Only the person who manages the league can do that."
        raise ApiError(403, "not_manager", message)
    return league


def _delete(db: Session, league_id: int) -> None:
    db.execute(delete(LeaguePicture).where(LeaguePicture.league_id == league_id))
    db.execute(delete(LeagueMember).where(LeagueMember.league_id == league_id))
    db.execute(delete(League).where(League.id == league_id))


@router.patch("/{league_id}", responses=documented(403, 404))
def rename_league(league_id: str, new: LeagueName, user: CurrentUser, db: Db) -> LeagueRead:
    _lock(db)
    league = _managed_league(league_id, user, db)
    league.name = new.name
    db.flush()
    result = _read_as(db, league, user)
    db.commit()
    return result


@router.delete("/{league_id}", status_code=204, responses=documented(403, 404))
def delete_league(league_id: str, user: CurrentUser, db: Db) -> None:
    _lock(db)
    _delete(db, _managed_league(league_id, user, db).id)
    db.commit()


@router.post("/{league_id}/leave", status_code=204, responses=documented(404))
def leave_league(league_id: str, user: CurrentUser, db: Db) -> None:
    _lock(db)
    league = my_league(league_id, user, db)
    if _member_ids(db, league.id) == [user.id]:
        _delete(db, league.id)  # nobody could ever see it again
    else:
        db.execute(
            delete(LeagueMember).where(
                LeagueMember.league_id == league.id, LeagueMember.user_id == user.id
            )
        )
    db.commit()


# The picture

PICTURE_BODY = {
    "required": True,
    "content": {
        f"image/{kind}": {"schema": {"type": "string", "format": "binary"}}
        for kind in ("jpeg", "png", "webp")
    },
}


@router.get(
    "/{league_id}/picture",
    response_class=Response,
    responses={200: {"content": {"image/webp": {}}}, **documented(404)},
)
def get_picture(league: MyLeague, request: Request, db: Db) -> Response:
    saved = db.get(LeaguePicture, league.id)
    if saved is None:
        raise ApiError(404, "not_found", "This league has no picture.")
    # An address with a version never shows another picture. Only the member's own browser may keep
    # it, and not a cache that others use too.
    current = request.query_params.get("v") == saved.version
    keep = "private, max-age=31536000, immutable" if current else "private, no-cache"
    headers = {"Cache-Control": keep, "X-Content-Type-Options": "nosniff"}
    return Response(saved.picture, media_type="image/webp", headers=headers)


def _manages(league_id: str, user: CurrentUser, db: Db) -> None:
    """Refuse others before reading what they send."""
    _managed_league(league_id, user, db)


def _save_picture(db: Session, league_id: str, user: User, picture: bytes) -> LeagueRead:
    _lock(db)
    league = _managed_league(league_id, user, db)  # again: that was before the upload
    new = {"version": secrets.token_hex(8), "picture": picture}
    db.execute(
        insert(LeaguePicture)
        .values(league_id=league.id, **new)
        .on_conflict_do_update(index_elements=[LeaguePicture.league_id], set_=new)
    )
    result = _read_as(db, league, user)
    db.commit()
    return result


@router.put(
    "/{league_id}/picture",
    dependencies=[Depends(_manages)],
    responses=documented(400, 403, 404, 413),
    openapi_extra={"requestBody": PICTURE_BODY},
)
async def set_picture(league_id: str, request: Request, user: CurrentUser, db: Db) -> LeagueRead:
    async with without_database(db):  # an upload can be slow
        picture = await read_picture(request)
    return await run_in_threadpool(_save_picture, db, league_id, user, picture)


@router.delete("/{league_id}/picture", responses=documented(403, 404))
def delete_picture(league_id: str, user: CurrentUser, db: Db) -> LeagueRead:
    _lock(db)
    league = _managed_league(league_id, user, db)
    db.execute(delete(LeaguePicture).where(LeaguePicture.league_id == league.id))
    result = _read_as(db, league, user)
    db.commit()
    return result


# The table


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
        db.scalars(
            select(User)
            .join(LeagueMember)
            .where(LeagueMember.league_id == league.id)
            .order_by(LeagueMember.joined_at, LeagueMember.user_id)  # as in _member_ids
        )
    )
    if user.id not in [member.id for member in members]:
        raise _not_found()  # left, or the league was deleted, at this very moment
    by_member, bot = _choices(db, members)

    def record(choices: list[Choice]) -> PickRecord:
        # All picks are scored, for the streaks. Only then the games from before the league go.
        scored = score_picks(choices)
        return pick_record(
            scored[choice.game_id]
            for choice in choices
            if choice.game.tipoff_at >= league.created_at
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
        league=_read(
            league,
            len(members),
            members[0].id == user.id,
            _picture_version(db, league.id),
        ),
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
    if not is_revealed(game, clock.now()):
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
