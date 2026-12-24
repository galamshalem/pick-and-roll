"""Accounts and cookie sessions."""

import hashlib
import secrets
from datetime import timedelta
from typing import Annotated

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from fastapi import APIRouter, Cookie, Depends, Request, Response
from sqlalchemy import delete, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.clock import Clock
from app.database import get_db
from app.errors import ApiError, documented
from app.models import LoginSession, User
from app.schemas import Credentials, PasswordChange, Registration, UserRead

COOKIE = "pr_session"

router = APIRouter(prefix="/auth", tags=["auth"])
hasher = PasswordHasher()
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


@router.post("/register", status_code=201, responses=documented(409))
def register(
    registration: Registration, db: Db, clock: ClockDep, request: Request, response: Response
) -> UserRead:
    user = User(
        email=registration.email,
        username=registration.username,
        password_hash=hasher.hash(registration.password),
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
    _start_session(db, user, clock, request, response)
    return UserRead.model_validate(user)


@router.post("/login", responses=documented(401))
def login(
    credentials: Credentials, db: Db, clock: ClockDep, request: Request, response: Response
) -> UserRead:
    user = db.scalar(select(User).where(User.email == credentials.email))
    password_hash = user.password_hash if user else _UNKNOWN_USER_HASH
    if not _password_matches(password_hash, credentials.password) or user is None:
        raise _wrong_login()
    _start_session(db, user, clock, request, response)
    return UserRead.model_validate(user)


@router.post("/logout", status_code=204, responses=documented(401))
def logout(
    session: Annotated[LoginSession, Depends(current_session)], db: Db, response: Response
) -> None:
    db.delete(session)
    db.commit()
    response.delete_cookie(COOKIE, path="/", httponly=True, samesite="lax")


@router.post("/password", status_code=204, responses=documented(400, 401))
def change_password(
    change: PasswordChange, session: Annotated[LoginSession, Depends(current_session)], db: Db
) -> None:
    """Keeps this session and ends the user's others, in one transaction."""
    # A 400 and not a 401, which would tell the frontend that the session ended.
    wrong = ApiError(400, "wrong_password", "Your current password is wrong.")
    checked = session.user.password_hash
    if not _password_matches(checked, change.current_password):
        raise wrong
    changed = db.execute(
        update(User)
        .where(User.id == session.user_id, User.password_hash == checked)
        .values(password_hash=hasher.hash(change.new_password))
    )
    if changed.rowcount == 0:  # another request changed it after our check
        db.rollback()
        raise wrong
    db.execute(
        delete(LoginSession).where(
            LoginSession.user_id == session.user_id, LoginSession.token_hash != session.token_hash
        )
    )
    db.commit()


@router.get("/me", responses=documented(401))
def me(user: CurrentUser) -> UserRead:
    return UserRead.model_validate(user)
