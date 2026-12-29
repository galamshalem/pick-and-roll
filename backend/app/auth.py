"""Accounts and cookie sessions."""

import hashlib
import secrets
from datetime import timedelta
from typing import Annotated

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from fastapi import APIRouter, Cookie, Depends, Request, Response
from fastapi.concurrency import run_in_threadpool
from sqlalchemy import delete, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.clock import Clock
from app.database import get_db
from app.errors import ApiError, documented
from app.limits import (
    CURRENT_PASSWORD,
    LOGIN,
    LOGIN_ADDRESS,
    LOGIN_EMAIL,
    AttemptsDep,
    VisitorAddress,
    WaitingLine,
)
from app.models import LoginSession, User
from app.schemas import Credentials, PasswordChange, Registration, UserRead

COOKIE = "pr_session"

router = APIRouter(prefix="/auth", tags=["auth"])
hasher = PasswordHasher()
# Each one takes 64 MB, and the whole server can have 512. The line is short enough to answer
# everybody in it within a few seconds, also on a slow server.
hashing = WaitingLine(at_once=2, waiting=30, seconds=5)
# Checked when no account has the address, so both failures take the same time.
_UNKNOWN_USER_HASH = hasher.hash(secrets.token_urlsafe())

Db = Annotated[Session, Depends(get_db)]


def get_clock(request: Request) -> Clock:
    return request.app.state.clock


ClockDep = Annotated[Clock, Depends(get_clock)]


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def current_session(
    db: Db, clock: ClockDep, token: Annotated[str | None, Cookie(alias=COOKIE)] = None
) -> LoginSession:
    session = db.get(LoginSession, _hash_token(token)) if token else None
    if session is None or session.expires_at <= clock.now():
        raise ApiError(401, "not_logged_in", "Please log in.")
    return session


def current_user(session: Annotated[LoginSession, Depends(current_session)]) -> User:
    return session.user


CurrentUser = Annotated[User, Depends(current_user)]


def _password_matches(password_hash: str, password: str) -> bool:
    try:
        return hasher.verify(password_hash, password)
    except (VerificationError, InvalidHashError):
        return False


def _wrong_login() -> ApiError:
    return ApiError(401, "invalid_credentials", "Wrong email or password.")


def _start_session(
    db: Session, user: User, clock: Clock, request: Request, response: Response
) -> None:
    settings = request.app.state.settings
    token = secrets.token_urlsafe(32)
    lifetime = timedelta(days=settings.session_days)
    now = clock.now()
    db.execute(delete(LoginSession).where(LoginSession.expires_at <= now))
    # From here on nobody else can write. If the password changed since we checked it, that change
    # ended all other sessions, and this one must not slip in after it.
    if db.scalar(select(User.password_hash).where(User.id == user.id)) != user.password_hash:
        db.rollback()
        raise _wrong_login()
    db.add(LoginSession(token_hash=_hash_token(token), user_id=user.id, expires_at=now + lifetime))
    db.commit()
    response.set_cookie(
        COOKIE,
        token,
        max_age=int(lifetime.total_seconds()),
        httponly=True,
        samesite="lax",
        secure=settings.cookie_secure,
        path="/",
    )


@router.post("/register", status_code=201, responses=documented(409, 429))
async def register(
    registration: Registration,
    db: Db,
    clock: ClockDep,
    attempts: AttemptsDep,
    address: VisitorAddress,
    request: Request,
    response: Response,
) -> UserRead:
    with attempts.attempt((attempts.registration, address)) as attempt:
        password_hash = await hashing.run(lambda: hasher.hash(registration.password))
        attempt.counts = True  # also when the name is taken

    def save() -> UserRead:
        user = _save_user(registration, password_hash, db, clock)
        _start_session(db, user, clock, request, response)
        return UserRead.model_validate(user)

    return await run_in_threadpool(save)


def _save_user(registration: Registration, password_hash: str, db: Session, clock: Clock) -> User:
    user = User(
        email=registration.email,
        username=registration.username,
        password_hash=password_hash,
        created_at=clock.now(),
    )
    db.add(user)
    try:
        db.flush()
    except IntegrityError:  # also when two requests arrive together: the database decides
        db.rollback()
        if db.scalar(select(User.id).where(User.email == registration.email)):
            message = "That email address already has an account."
            raise ApiError(409, "email_taken", message) from None
        raise ApiError(409, "username_taken", "That username is already taken.") from None
    return user


@router.post("/login", responses=documented(401, 429))
async def login(
    credentials: Credentials,
    db: Db,
    clock: ClockDep,
    attempts: AttemptsDep,
    address: VisitorAddress,
    request: Request,
    response: Response,
) -> UserRead:
    email = credentials.email

    def check() -> User | None:
        user = db.scalar(select(User).where(User.email == email))
        db.close()  # gives the connection back before the slow part
        password_hash = user.password_hash if user else _UNKNOWN_USER_HASH
        return user if _password_matches(password_hash, credentials.password) else None

    with attempts.attempt(
        (LOGIN, f"{email} {address}"), (LOGIN_ADDRESS, address), (LOGIN_EMAIL, email)
    ) as attempt:
        user = await hashing.run(check)
        if user is None:
            attempt.counts = True
            raise _wrong_login()
        attempt.clears.add(LOGIN)
    await run_in_threadpool(_start_session, db, user, clock, request, response)
    return UserRead.model_validate(user)


@router.post("/logout", status_code=204, responses=documented(401))
def logout(
    session: Annotated[LoginSession, Depends(current_session)], db: Db, response: Response
) -> None:
    db.delete(session)
    db.commit()
    response.delete_cookie(COOKIE, path="/", httponly=True, samesite="lax")


@router.post("/password", status_code=204, responses=documented(400, 401, 429))
async def change_password(
    change: PasswordChange,
    session: Annotated[LoginSession, Depends(current_session)],
    user: CurrentUser,
    db: Db,
    attempts: AttemptsDep,
) -> None:
    # A 400 and not a 401, which would tell the frontend that the session ended.
    wrong = ApiError(400, "wrong_password", "Your current password is wrong.")
    db.close()  # gives the connection back while we wait. What we read stays readable

    def check() -> str | None:
        if not _password_matches(user.password_hash, change.current_password):
            return None
        return hasher.hash(change.new_password)

    with attempts.attempt((CURRENT_PASSWORD, str(user.id))) as attempt:
        new_hash = await hashing.run(check)
        if new_hash is None:
            attempt.counts = True
            raise wrong
    if not await run_in_threadpool(_save_password, db, session, user, new_hash):
        raise wrong  # another request changed it after our check


def _save_password(db: Session, session: LoginSession, user: User, new_hash: str) -> bool:
    """Keeps this session and ends the user's others, in one transaction."""
    changed = db.execute(
        update(User)
        .where(User.id == user.id, User.password_hash == user.password_hash)
        .values(password_hash=new_hash)
    )
    if changed.rowcount == 0:
        db.rollback()
        return False
    db.execute(
        delete(LoginSession).where(
            LoginSession.user_id == user.id, LoginSession.token_hash != session.token_hash
        )
    )
    db.commit()
    return True


@router.get("/me", responses=documented(401))
def me(user: CurrentUser) -> UserRead:
    return UserRead.model_validate(user)
