"""The API's shapes. They mirror ../openapi.yaml, which is the contract."""

from datetime import date, datetime
from typing import Annotated, Literal

from pydantic import (
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    StrictInt,
    StringConstraints,
    computed_field,
)

from app import images
from app.nba import Conference

Side = Literal["home", "away"]
GameStatus = Literal["scheduled", "live", "final", "postponed", "cancelled"]


class Health(BaseModel):
    status: Literal["ok"] = "ok"
    sample_data: bool


class Error(BaseModel):
    code: str
    message: str


def _normal_email(value: object) -> object:
    """Upper and lower case are the same address, and a pasted one often has spaces around it."""
    return value.strip().lower() if isinstance(value, str) else value


Email = Annotated[
    str,
    Field(max_length=254, pattern=r"^[^@\s]+@[^@\s.]+(\.[^@\s.]+)+$"),
    BeforeValidator(_normal_email),  # runs before the rules above
]
Password = Annotated[str, Field(min_length=8, max_length=128)]


class Credentials(BaseModel):
    email: Email
    password: Password


class Registration(Credentials):
    username: Annotated[str, Field(pattern=r"^[A-Za-z0-9_]{3,20}$")]


class PasswordChange(BaseModel):
    current_password: Annotated[str, Field(min_length=1, max_length=128)]
    new_password: Password


class UserRead(BaseModel):
    """The user's own account. The address is private: never add it to another answer."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    username: str
    email: str | None
    created_at: datetime


class TeamSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    abbreviation: str
    name: str

    @computed_field
    @property
    def logo_url(self) -> str:
        return images.logo_url(self.abbreviation)


class TeamRead(TeamSummary):
    wins: Annotated[int, Field(ge=0)]
    losses: Annotated[int, Field(ge=0)]


class TeamStanding(TeamRead):
    conference: Conference
    rank: Annotated[int, Field(ge=1, le=15)]


class PointsRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    base: int
    upset: int
    heat_check: int
    total: int


class PickRead(BaseModel):
    side: Side
    locked_at: datetime
    result: Literal["pending", "correct", "wrong", "void"]
    points: PointsRead | None
    streak: Annotated[int, Field(ge=0)] | None
    points_after: Annotated[int, Field(ge=0)] | None


class BotForecast(BaseModel):
    side: Side
    home_win_probability: Annotated[float, Field(ge=0, le=1)]
    reasons: list[str]


class GameRead(BaseModel):
    id: str
    date: date
    tipoff_at: datetime
    status: GameStatus
    picks_open: bool
    revealed: bool
    neutral_site: bool
    home: TeamRead
    away: TeamRead
    home_score: int | None
    away_score: int | None
    winner: Side | None
    pick: PickRead | None
    bot: BotForecast | None


class GameDay(BaseModel):
    date: date
    has_schedule: bool
    games: list[GameRead]


class TeamSchedule(BaseModel):
    team: TeamSummary
    games: list[GameRead]
    is_complete: bool  # whether every month of the regular season was imported


class PointSource(BaseModel):
    count: Annotated[int, Field(ge=0)]
    points: Annotated[int, Field(ge=0)]


class PointSources(BaseModel):
    correct_picks: PointSource
    upsets: PointSource
    heat_checks: PointSource


class PickPage(BaseModel):
    total: int
    points: int
    sources: PointSources
    games: list[GameRead]


class PickCreate(BaseModel):
    side: Side


class PlayerAverages(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    games: int
    minutes: float
    points: float
    rebounds: float
    assists: float
    steals: float
    blocks: float
    field_goal_pct: float | None
    three_point_pct: float | None
    free_throw_pct: float | None


class Absence(BaseModel):
    games_missed: Annotated[int, Field(ge=0)]
    since: date | None
    last_played: date | None


class Availability(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    status: Literal["available", "questionable", "out", "unknown"]
    reason: str | None = None
    expected_return: date | None = None
    updated_at: datetime | None = None
    absence: Absence | None = None


class PlayerRead(BaseModel):
    id: str
    name: str
    jersey: str | None
    position: str | None
    averages: PlayerAverages | None
    availability: Availability

    @computed_field
    @property
    def photo_url(self) -> str:
        return images.photo_url(self.id)


class PlayerSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    jersey: str | None
    position: str | None
    roster_status: Literal["on_team", "no_team", "retired"]
    team_id: str | None

    @computed_field
    @property
    def photo_url(self) -> str:
        return images.photo_url(self.id)


class GamePlayer(BaseModel):
    id: str
    name: str
    has_page: bool

    @computed_field
    @property
    def photo_url(self) -> str:
        return images.photo_url(self.id)


class Period(BaseModel):
    home: int
    away: int


class BestPlayer(BaseModel):
    player: GamePlayer
    points: int
    rebounds: int
    assists: int


class GameEvent(BaseModel):
    kind: Literal["overtime", "comeback", "late_winner", "injury", "ejection", "flagrant_foul"]
    side: Side | None
    player: GamePlayer | None
    period: int | None
    clock: str | None
    body_part: str | None
    points: int | None
    overtimes: int | None


class GameDetailsRead(BaseModel):
    periods: list[Period]
    home_best: BestPlayer
    away_best: BestPlayer
    events: list[GameEvent]


class GameRecap(BaseModel):
    game: GameRead
    details: GameDetailsRead | None


class Recap(BaseModel):
    date: date
    previous_date: date | None
    next_date: date | None
    has_schedule: bool
    games: list[GameRecap]


class TradeMove(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    player_id: str
    name: str
    position: str | None
    from_team_id: str
    to_team_id: str

    @computed_field
    @property
    def photo_url(self) -> str:
        return images.photo_url(self.player_id)


class TradeRead(BaseModel):
    id: int
    version: int
    found_at: datetime
    teams: list[TeamSummary]
    moves: list[TradeMove]
    with_draft_picks: bool
    with_cash: bool


class TradeNews(BaseModel):
    trades: list[TradeRead]


class SeenTrade(BaseModel):
    id: StrictInt
    version: StrictInt


class CloseTrades(BaseModel):
    trades: Annotated[list[SeenTrade], Field(min_length=1, max_length=100)]


class TeamPage(BaseModel):
    team: TeamSummary
    wins: int
    losses: int
    stats_updated_at: datetime | None
    injuries_updated_at: datetime | None
    players: list[PlayerRead]


class Draft(BaseModel):
    year: int
    round: int
    pick: int
    team: str | None


class CareerPeriod(BaseModel):
    model_config = ConfigDict(validate_by_name=True, validate_by_alias=True)

    from_: Annotated[int, Field(alias="from")]
    to: int | None


class CareerTeam(BaseModel):
    name: str
    team_id: str | None = None  # filled in for every answer (players.py), also in older careers
    logo_url: str | None
    periods: list[CareerPeriod]


class Title(BaseModel):
    season: str
    team: str


class Award(BaseModel):
    name: str
    college: bool
    seasons: Annotated[list[str], Field(min_length=1)]


class CareerTotals(BaseModel):
    games: int
    points: int
    rebounds: int
    assists: int
    steals: int
    blocks: int
    double_doubles: int | None
    triple_doubles: int | None


class SeasonLine(BaseModel):
    season: str
    team: str | None  # null in a whole-season row for several teams
    averages: PlayerAverages


class CareerStats(BaseModel):
    averages: PlayerAverages | None
    totals: CareerTotals | None
    seasons: list[SeasonLine]


class Career(BaseModel):
    """Also how a career is saved (models.PlayerCareer)."""

    age: int | None
    height_inches: int | None
    weight_pounds: int | None
    birthplace: str | None
    draft: Draft | None
    joined: int | None
    seasons_played: int
    teams: list[CareerTeam]
    titles: list[Title]
    awards: list[Award]
    regular_season: CareerStats
    playoffs: CareerStats


class AllTimePlace(BaseModel):
    stat: Literal["three_pointers", "points", "rebounds", "assists"]
    rank: Annotated[int, Field(ge=1, le=10)]
    total: Annotated[int, Field(ge=1)]


class PlayerPage(BaseModel):
    id: str
    name: str
    nicknames: list[str]
    jersey: str | None
    position: str | None
    roster_status: Literal["on_team", "no_team", "retired"]
    team: TeamSummary | None  # null, like the next one, unless he is on a team
    availability: Availability | None
    all_time: list[AllTimePlace]
    career: Career | None
    career_updated_at: datetime | None

    @computed_field
    @property
    def photo_url(self) -> str:
        return images.large_photo_url(self.id)


Share = Annotated[float, Field(ge=0, le=1)]


class LeagueName(BaseModel):
    # The length counts after trimming.
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=50)]


class JoinLeague(BaseModel):
    invite_code: Annotated[str, Field(min_length=1, max_length=20)]


class LeagueRead(BaseModel):
    id: int
    name: str
    invite_code: str
    member_count: Annotated[int, Field(ge=1)]
    is_manager: bool
    created_at: datetime
    picture_url: str | None


class PickRecord(BaseModel):
    """The contract's `Record`: finished picks only."""

    correct: Annotated[int, Field(ge=0)]
    wrong: Annotated[int, Field(ge=0)]
    points: Annotated[int, Field(ge=0)]
    accuracy: Share | None


class SameGames(BaseModel):
    me: PickRecord
    bot: PickRecord


class BestTeam(TeamSummary):
    correct: Annotated[int, Field(ge=1)]
    wrong: Annotated[int, Field(ge=0)]


class Stats(BaseModel):
    me: PickRecord
    same_games: SameGames
    current_streak: Annotated[int, Field(ge=0)]
    best_streak: Annotated[int, Field(ge=0)]
    best_team: BestTeam | None


class StandingRow(BaseModel):
    rank: Annotated[int, Field(ge=1)]
    username: str
    is_bot: bool
    is_me: bool
    record: PickRecord


class Standings(BaseModel):
    league: LeagueRead
    rows: list[StandingRow]


class LeaguePick(BaseModel):
    username: str
    side: Side


class BotReport(BaseModel):
    season: str
    games: Annotated[int, Field(ge=0)]
    accuracy: Share
    brier_score: Share
    always_home_accuracy: Share
    better_record_accuracy: Share
    home_rate_brier_score: Share
    tuned_on: list[str]
