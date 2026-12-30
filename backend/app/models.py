"""How data is stored. The API's shapes are in schemas.py."""

from datetime import date as Date
from datetime import datetime
from typing import Any, Literal

from sqlalchemy import (
    JSON,
    CheckConstraint,
    ForeignKey,
    Index,
    LargeBinary,
    String,
    UniqueConstraint,
    text,
)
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
    # Lower case, only for logging in. Null for accounts from before email login. Older databases
    # get this column in database.py, which must create the same one.
    email: Mapped[str | None] = mapped_column(
        String(254, collation="NOCASE"), unique=True, index=True
    )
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
    # It reached its tip-off at some moment, and is closed for good. Ask is_revealed in reveal.py,
    # because this is only written when the game is saved. Older databases get it in database.py.
    revealed: Mapped[bool] = mapped_column(default=False, server_default=text("0"))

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

    @property
    def side(self) -> Literal["home", "away"]:
        """The team the bot picks."""
        return "home" if self.home_win_probability >= 0.5 else "away"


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


class League(Base):
    __tablename__ = "leagues"
    __table_args__ = {"sqlite_autoincrement": True}  # never reuse an id

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(50))
    invite_code: Mapped[str] = mapped_column(String(8), unique=True)
    created_at: Mapped[datetime] = mapped_column(UtcDateTime)


class LeagueMember(Base):
    __tablename__ = "league_members"

    league_id: Mapped[int] = mapped_column(
        ForeignKey("leagues.id", ondelete="CASCADE"), primary_key=True
    )
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True, index=True
    )
    # The earliest member manages the league.
    joined_at: Mapped[datetime] = mapped_column(UtcDateTime)


class LeaguePicture(Base):
    __tablename__ = "league_pictures"

    league_id: Mapped[int] = mapped_column(
        ForeignKey("leagues.id", ondelete="CASCADE"), primary_key=True
    )
    # Random, and new for every picture. Before the picture, so SQLite can read it without that.
    version: Mapped[str] = mapped_column(String(16))
    picture: Mapped[bytes] = mapped_column(LargeBinary)  # WebP


class GameDetails(Base):
    """How a finished game went, worked out from ESPN's summary (espn/summaries.py). Players are
    kept with their names, because they can leave the league."""

    __tablename__ = "game_details"

    game_id: Mapped[str] = mapped_column(
        ForeignKey("games.id", ondelete="CASCADE"), primary_key=True
    )
    read_at: Mapped[datetime] = mapped_column(UtcDateTime)
    has_report: Mapped[bool]  # whether ESPN had written about the game by then
    # What the periods add up to. If the game's score was corrected since, read it again.
    home_score: Mapped[int]
    away_score: Mapped[int]
    periods: Mapped[list[dict[str, int]]] = mapped_column(JSON)
    home_best: Mapped[dict[str, Any]] = mapped_column(JSON)
    away_best: Mapped[dict[str, Any]] = mapped_column(JSON)
    events: Mapped[list[dict[str, Any]]] = mapped_column(JSON)
    players: Mapped[dict[str, dict[str, str]]] = mapped_column(JSON)  # all who played, by id
    # The ids of those who could have played, but the coach decided otherwise. Null in games that
    # were read before we kept it. Older databases get the column in database.py.
    benched: Mapped[list[str] | None] = mapped_column(JSON(none_as_null=True))


class ExitReport(Base):
    """The injury list said that a player had to leave a game. That line is soon replaced by the
    next news, so it is kept here. recap.py finds the game it was about."""

    __tablename__ = "exit_reports"

    # Not a foreign key: players leave rosters.
    player_id: Mapped[str] = mapped_column(primary_key=True)
    reported_at: Mapped[datetime] = mapped_column(UtcDateTime, primary_key=True, index=True)
    weekday: Mapped[int | None]  # of the game, 0 for Monday, if it was named
    body_part: Mapped[str | None]


class Meta(Base):
    """Facts about the database itself, such as whether it holds sample data."""

    __tablename__ = "meta"

    key: Mapped[str] = mapped_column(primary_key=True)
    value: Mapped[str]


class RosterPlayer(Base):
    """A player on a current roster. Averages and injuries are matched by id."""

    __tablename__ = "roster_players"

    id: Mapped[str] = mapped_column(primary_key=True)
    team_id: Mapped[str] = mapped_column(ForeignKey("teams.id"), index=True)
    name: Mapped[str]
    jersey: Mapped[str | None]
    position: Mapped[str | None]


class FormerPlayer(Base):
    """A player on no roster, who keeps a page (former_players.py)."""

    __tablename__ = "former_players"
    __table_args__ = (CheckConstraint("status IN ('no_team', 'retired')", name="status"),)

    id: Mapped[str] = mapped_column(primary_key=True)
    name: Mapped[str]
    jersey: Mapped[str | None]
    position: Mapped[str | None]
    status: Mapped[str]
    left_at: Mapped[datetime | None] = mapped_column(UtcDateTime)  # null: before we looked
    checked_at: Mapped[datetime | None] = mapped_column(UtcDateTime)  # when ESPN said the status


class Trade(Base):
    """Moves that belong together. What was in it is in its moves."""

    __tablename__ = "trades"
    __table_args__ = {"sqlite_autoincrement": True}  # never reuse an id

    id: Mapped[int] = mapped_column(primary_key=True)
    found_at: Mapped[datetime] = mapped_column(UtcDateTime, index=True)
    # Goes up when a player joins. What was closed is one version.
    version: Mapped[int] = mapped_column(default=1)
    # A player went back, or came again, at this time. Not shown until the rosters of all its teams
    # were read since then (null).
    unsettled_since: Mapped[datetime | None] = mapped_column(UtcDateTime)


class PlayerMove(Base):
    """A player who left a team's roster, and the team they turned up at (moves.py)."""

    __tablename__ = "player_moves"

    id: Mapped[int] = mapped_column(primary_key=True)
    # Not a foreign key, and with a name: rosters are deleted, and a trade must survive that.
    player_id: Mapped[str] = mapped_column(index=True)
    name: Mapped[str]
    position: Mapped[str | None]
    from_team_id: Mapped[str] = mapped_column(ForeignKey("teams.id"))
    to_team_id: Mapped[str | None] = mapped_column(ForeignKey("teams.id"))  # null: on no roster
    last_seen_at: Mapped[datetime] = mapped_column(UtcDateTime)  # on the old team
    left_at: Mapped[datetime] = mapped_column(UtcDateTime)  # when we first saw a change
    found_at: Mapped[datetime | None] = mapped_column(UtcDateTime)  # on the new team
    # Taken back, for now or for good, and when that last changed. At first the same as found_at.
    undone: Mapped[bool] = mapped_column(default=False)
    changed_at: Mapped[datetime | None] = mapped_column(UtcDateTime)
    # Both rosters were read often enough to know that nothing else happened in between.
    regular: Mapped[bool] = mapped_column(default=False)
    # What the league's list says: a trade, something else, or nothing (null).
    confirmed: Mapped[bool | None]
    with_draft_picks: Mapped[bool] = mapped_column(default=False)
    with_cash: Mapped[bool] = mapped_column(default=False)
    trade_id: Mapped[int | None] = mapped_column(
        ForeignKey("trades.id", ondelete="SET NULL"), index=True
    )


class TradeClosed(Base):
    """This user doesn't want to see this version of the trade again."""

    __tablename__ = "trades_closed"

    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    trade_id: Mapped[int] = mapped_column(
        ForeignKey("trades.id", ondelete="CASCADE"), primary_key=True, index=True
    )
    version: Mapped[int]


class SeasonAverages(Base):
    """One player's averages this season. Percentages are null without attempts."""

    __tablename__ = "season_averages"
    __table_args__ = (CheckConstraint("games >= 1", name="has_played"),)

    # Not a foreign key: ESPN also lists players who are on no roster now.
    player_id: Mapped[str] = mapped_column(primary_key=True)
    season: Mapped[int]
    games: Mapped[int]
    minutes: Mapped[float]
    points: Mapped[float]
    rebounds: Mapped[float]
    assists: Mapped[float]
    steals: Mapped[float]
    blocks: Mapped[float]
    field_goal_pct: Mapped[float | None]
    three_point_pct: Mapped[float | None]
    free_throw_pct: Mapped[float | None]


class Injury(Base):
    """A player on ESPN's injury list."""

    __tablename__ = "injuries"
    __table_args__ = (
        CheckConstraint("status IN ('questionable', 'out', 'unknown')", name="status"),
    )

    player_id: Mapped[str] = mapped_column(primary_key=True)
    status: Mapped[str]
    reason: Mapped[str | None]
    expected_return: Mapped[Date | None]
    # ESPN says "Out", and also that it is decided just before the game: see availability in
    # teams.py. Older databases get it in database.py.
    game_time_decision: Mapped[bool] = mapped_column(default=False, server_default=text("0"))
    updated_at: Mapped[datetime | None] = mapped_column(UtcDateTime)


class PlayerCareer(Base):
    """A player's career as we last fetched it (careers.py), in the shape of the API."""

    __tablename__ = "player_careers"

    # Not a foreign key: rosters are deleted and saved again, and a career must survive that.
    player_id: Mapped[str] = mapped_column(primary_key=True)
    fetched_at: Mapped[datetime] = mapped_column(UtcDateTime)
    career: Mapped[dict[str, Any]] = mapped_column(JSON)


class PlayerTotals(Base):
    """The newest career totals of a player who is in an all-time list (all_time.py)."""

    __tablename__ = "player_totals"

    # Not a foreign key: his place in the lists stays when he is on no roster any more.
    player_id: Mapped[str] = mapped_column(primary_key=True)
    three_pointers: Mapped[int]
    points: Mapped[int]
    rebounds: Mapped[int]
    assists: Mapped[int]
    read_at: Mapped[datetime] = mapped_column(UtcDateTime)


class ImportRun(Base):
    """When each kind of data was last imported successfully."""

    __tablename__ = "import_runs"

    # "injuries", "averages", "transactions", "roster:<team id>", or "games:<YYYYMM>" for a complete
    # month
    name: Mapped[str] = mapped_column(primary_key=True)
    succeeded_at: Mapped[datetime] = mapped_column(UtcDateTime)
