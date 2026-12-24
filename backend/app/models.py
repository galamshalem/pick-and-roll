"""How data is stored. The API's shapes are in schemas.py."""

from datetime import date as Date
from datetime import datetime

from sqlalchemy import JSON, CheckConstraint, ForeignKey, Index, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base, UtcDateTime

SIDES = "('home', 'away')"


class User(Base):
    __tablename__ = "users"
    # Never reuse the id of a deleted user.
    __table_args__ = {"sqlite_autoincrement": True}

    id: Mapped[int] = mapped_column(primary_key=True)
    # NOCASE: "Dana" and "dana" are the same account, so nobody can pose as somebody else.
    username: Mapped[str] = mapped_column(String(20, collation="NOCASE"), unique=True)
    password_hash: Mapped[str]
    created_at: Mapped[datetime] = mapped_column(UtcDateTime)


class LoginSession(Base):
    __tablename__ = "login_sessions"

    # sha256 of the cookie, so a copy of the database can't be used to log in.
    token_hash: Mapped[str] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    expires_at: Mapped[datetime] = mapped_column(UtcDateTime)

    user: Mapped[User] = relationship()


class Team(Base):
    __tablename__ = "teams"

    id: Mapped[str] = mapped_column(primary_key=True)
    abbreviation: Mapped[str]
    name: Mapped[str]


class Game(Base):
    __tablename__ = "games"
    __table_args__ = (
        CheckConstraint(
            "status IN ('scheduled', 'live', 'final', 'postponed', 'cancelled')", name="status"
        ),
        CheckConstraint(f"winner IN {SIDES}", name="winner"),
        CheckConstraint("(status = 'final') = (winner IS NOT NULL)", name="final_has_winner"),
        Index("ix_games_season_tipoff", "season", "tipoff_at"),
    )

    id: Mapped[str] = mapped_column(primary_key=True)
    # The ESPN event that updates this game. It differs from `id` once a postponed game gets
    # a makeup date, because ESPN gives the makeup game a new id.
    espn_id: Mapped[str] = mapped_column(unique=True)
    season: Mapped[int]  # the year the season ends
    # Only regular-season games count, and the NBA Cup final does not.
    counts_for_record: Mapped[bool]
    date: Mapped[Date] = mapped_column(index=True)  # US Eastern
    tipoff_at: Mapped[datetime] = mapped_column(UtcDateTime)
    status: Mapped[str]
    neutral_site: Mapped[bool]
    home_team_id: Mapped[str] = mapped_column(ForeignKey("teams.id"))
    away_team_id: Mapped[str] = mapped_column(ForeignKey("teams.id"))
    home_score: Mapped[int | None]
    away_score: Mapped[int | None]
    winner: Mapped[str | None]
    # ESPN's record from before this game, for when our own history is incomplete.
    espn_home_wins: Mapped[int | None]
    espn_home_losses: Mapped[int | None]
    espn_away_wins: Mapped[int | None]
    espn_away_losses: Mapped[int | None]

    home: Mapped[Team] = relationship(foreign_keys=[home_team_id], lazy="joined")
    away: Mapped[Team] = relationship(foreign_keys=[away_team_id], lazy="joined")
    forecast: Mapped["Forecast | None"] = relationship(lazy="joined")


class Forecast(Base):
    """The bot's forecast. Written once, before tip-off, and never changed."""

    __tablename__ = "forecasts"
    __table_args__ = (CheckConstraint("home_win_probability BETWEEN 0 AND 1", name="probability"),)

    game_id: Mapped[str] = mapped_column(ForeignKey("games.id"), primary_key=True)
    home_win_probability: Mapped[float]
    reasons: Mapped[list[str]] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(UtcDateTime)


class Pick(Base):
    """Only the choice is stored. Results and points are worked out from it (scoring.py)."""

    __tablename__ = "picks"
    __table_args__ = (
        UniqueConstraint("user_id", "game_id", name="one_pick_per_game"),
        CheckConstraint(f"side IN {SIDES}", name="side"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    game_id: Mapped[str] = mapped_column(ForeignKey("games.id"), index=True)
    side: Mapped[str]
    locked_at: Mapped[datetime] = mapped_column(UtcDateTime)

    game: Mapped[Game] = relationship()


class Meta(Base):
    """Facts about the database itself, such as whether it holds sample data."""

    __tablename__ = "meta"

    key: Mapped[str] = mapped_column(primary_key=True)
    value: Mapped[str]
