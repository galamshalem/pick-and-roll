"""The API's shapes. They mirror ../openapi.yaml, which is the contract."""

from datetime import date, datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, computed_field

from app import images

Side = Literal["home", "away"]
GameStatus = Literal["scheduled", "live", "final", "postponed", "cancelled"]


class Health(BaseModel):
    status: Literal["ok"] = "ok"


class Error(BaseModel):
    code: str
    message: str


class Credentials(BaseModel):
    username: Annotated[str, Field(pattern=r"^[A-Za-z0-9_]{3,20}$")]
    password: Annotated[str, Field(min_length=8, max_length=128)]


class UserRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    username: str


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


class BotForecast(BaseModel):
    side: Side
    home_win_probability: Annotated[float, Field(ge=0, le=1)]
    reasons: list[str]


class GameRead(BaseModel):
    id: str
    date: date
    tipoff_at: datetime
    status: GameStatus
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
    games: list[GameRead]


class PickPage(BaseModel):
    total: int
    points: int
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


class Availability(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    status: Literal["available", "questionable", "out", "unknown"]
    reason: str | None = None
    expected_return: date | None = None
    updated_at: datetime | None = None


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


class TeamPage(BaseModel):
    team: TeamSummary
    wins: int
    losses: int
    stats_updated_at: datetime | None
    injuries_updated_at: datetime | None
    players: list[PlayerRead]


Share = Annotated[float, Field(ge=0, le=1)]


class BotReport(BaseModel):
    season: str
    games: Annotated[int, Field(ge=0)]
    accuracy: Share
    brier_score: Share
    always_home_accuracy: Share
    better_record_accuracy: Share
    home_rate_brier_score: Share
    tuned_on: list[str]
