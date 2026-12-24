"""Elo ratings and the forecasts made from them.

Every team has a rating, 1500 on average. The chance of winning depends on the gap between two
ratings, plus points for the home court and for rest. After a game the winner takes points from the
loser: more when the result was a surprise. Between seasons every rating is pulled towards 1500.

Only a plain list of games goes in, so the same games always give the same forecasts.
"""

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date
from itertools import groupby

AVERAGE_RATING = 1500.0
MOST_REST_DAYS = 3  # more days off than this make no further difference


@dataclass(frozen=True)
class Game:
    season: int  # the year it ends
    date: date  # US Eastern
    home: str
    away: str
    neutral_site: bool = False
    counts: bool = True  # in the standings
    home_score: int | None = None  # None: not played yet
    away_score: int | None = None

    @property
    def home_won(self) -> bool | None:
        if self.home_score is None or self.away_score is None:
            return None
        return self.home_score > self.away_score


@dataclass(frozen=True)
class Settings:
    """All in rating points, except `carry_over`. Zero switches an extra off."""

    k: float  # how much one game can change a rating
    home_court: float
    carry_over: float  # the share of a rating's distance from average kept for a new season
    back_to_back: float = 0.0  # taken from a team that also played the day before
    rest_day: float = 0.0  # for each full day off before the game, up to three
    margin: bool = False  # big wins change ratings more


@dataclass(frozen=True)
class Forecast:
    """The home team's chance, and the rating points behind it (positive helps the home team)."""

    home_win_probability: float
    rating_gap: float
    home_court: float
    rest: float


def win_probability(points: float) -> float:
    """The chance of winning with this many rating points more than the opponent."""
    return 1 / (1 + 10 ** (-points / 400))


def margin_factor(margin: int, winner_points: float) -> float:
    """Bigger wins count more, with less and less effect. The second part (from the well-known
    FiveThirtyEight formula) keeps strong teams, who win big more often, from rising too far."""
    return (margin + 3) ** 0.8 / (7.5 + 0.006 * winner_points)


class Ratings:
    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._ratings: dict[str, float] = {}
        self._last_game: dict[str, date] = {}
        self._season: int | None = None

    def rating(self, team: str) -> float:
        return self._ratings.get(team, AVERAGE_RATING)

    def start_season(self, season: int) -> None:
        if self._season is not None and season != self._season:
            if season < self._season:
                raise ValueError("Seasons must be in order")
            keep = self._settings.carry_over ** (season - self._season)
            for team, rating in self._ratings.items():
                self._ratings[team] = AVERAGE_RATING + keep * (rating - AVERAGE_RATING)
            self._last_game.clear()
        self._season = season

    def _rest_points(self, team: str, day: date) -> float:
        last = self._last_game.get(team)
        days_off = MOST_REST_DAYS if last is None else (day - last).days - 1
        points = self._settings.rest_day * min(days_off, MOST_REST_DAYS)
        return points - self._settings.back_to_back if days_off == 0 else points

    def forecast(self, game: Game) -> Forecast:
        rating_gap = self.rating(game.home) - self.rating(game.away)
        home_court = 0.0 if game.neutral_site else self._settings.home_court
        rest = self._rest_points(game.home, game.date) - self._rest_points(game.away, game.date)
        return Forecast(
            home_win_probability=win_probability(rating_gap + home_court + rest),
            rating_gap=rating_gap,
            home_court=home_court,
            rest=rest,
        )

    def add_result(self, game: Game, forecast: Forecast) -> None:
        # The schedule is known in advance, so an unplayed game counts for rest as well.
        self._last_game[game.home] = self._last_game[game.away] = game.date
        if game.home_won is None:
            return
        change = self._settings.k * (game.home_won - forecast.home_win_probability)
        if self._settings.margin:
            points = forecast.rating_gap + forecast.home_court + forecast.rest
            change *= margin_factor(
                abs(game.home_score - game.away_score), points if game.home_won else -points
            )
        self._ratings[game.home] = self.rating(game.home) + change
        self._ratings[game.away] = self.rating(game.away) - change


def forecast_games(games: Iterable[Game], settings: Settings) -> list[Forecast]:
    """A forecast for every game, in the same order.

    `games` must be in order of date. All games of a date are forecast before any of their results
    is used, so a forecast knows only results from earlier dates.
    """
    ratings = Ratings(settings)
    forecasts: list[Forecast] = []
    previous: date | None = None
    for day, group in groupby(games, key=lambda game: game.date):
        if previous is not None and day < previous:
            raise ValueError("Games must be in order of date")
        previous = day
        todays = list(group)
        ratings.start_season(todays[0].season)
        todays_forecasts = [ratings.forecast(game) for game in todays]
        for game, forecast in zip(todays, todays_forecasts, strict=True):
            ratings.add_result(game, forecast)
        forecasts += todays_forecasts
    return forecasts
