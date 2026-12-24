"""Chooses the bot's settings on the tuning seasons. It never opens the test season.

    uv run python -m app.bot.tune

Each version adds one idea to the best simpler version. All its settings are searched again, one
at a time, until no change lowers the average Brier score of the two tuning seasons. A version
replaces the simpler one only if its Brier score is at least CLEARLY_BETTER lower in BOTH seasons.
"""

import sys
from collections.abc import Sequence
from dataclasses import dataclass, replace
from pathlib import Path

from app.bot.evaluation import Evaluation, evaluate, home_win_rate
from app.bot.history import HISTORY_DIR, HistoryError, read_season
from app.bot.model import Game, Settings, forecast_games
from app.bot.settings import FINAL_SETTINGS, TUNING_SEASONS, WARM_UP_SEASON
from app.nba import season_label

CLEARLY_BETTER = 0.0005  # decided before the first search

SEARCH: dict[str, tuple[float, ...]] = {
    "k": (4, 6, 8, 10, 12, 14, 16, 18, 20, 24, 28, 32, 40),
    "home_court": (20, 30, 40, 50, 60, 70, 80, 90, 100, 120),
    "carry_over": (0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0),
    "back_to_back": (0, 10, 20, 30, 40, 50, 60, 80, 100),
    "rest_day": (0, 3, 6, 9, 12, 15, 20, 30),
}
BASE = ("k", "home_court", "carry_over")
START = Settings(k=20, home_court=60, carry_over=0.7)


@dataclass(frozen=True)
class Version:
    name: str
    settings: Settings
    searched: tuple[str, ...]
    results: tuple[Evaluation, ...]  # one for each tuning season

    @property
    def average_brier(self) -> float:
        return sum(result.brier_score for result in self.results) / len(self.results)

    def edges(self) -> list[str]:
        """Settings at the end of their range, where a better value may lie outside. Zero is a
        natural end: it means "off"."""
        values = {name: getattr(self.settings, name) for name in self.searched}
        return [
            name
            for name, value in values.items()
            if value == SEARCH[name][-1] or (value == SEARCH[name][0] and value != 0)
        ]


def evaluate_seasons(
    seasons: Sequence[Sequence[Game]], settings: Settings
) -> tuple[Evaluation, ...]:
    """Run through all seasons in order and score every one after the warm-up season."""
    games = [game for season in seasons for game in season]
    forecasts = forecast_games(games, settings)
    home_rate = home_win_rate([game for season in seasons[1:] for game in season])
    results = []
    start = len(seasons[0])
    for season in seasons[1:]:
        end = start + len(season)
        results.append(evaluate(season, forecasts[start:end], home_rate))
        start = end
    return tuple(results)


def search(
    name: str, seasons: Sequence[Sequence[Game]], start: Settings, names: tuple[str, ...]
) -> Version:
    known: dict[Settings, Version] = {}

    def attempt(settings: Settings) -> Version:
        if settings not in known:
            results = evaluate_seasons(seasons, settings)
            known[settings] = Version(name, settings, names, results)
        return known[settings]

    best = attempt(start)
    while True:
        before = best
        for setting in names:
            for value in SEARCH[setting]:
                candidate = attempt(replace(best.settings, **{setting: value}))
                if candidate.average_brier < best.average_brier:
                    best = candidate
        if best is before:
            return best


def is_clearly_better(new: Version, simpler: Version) -> bool:
    return all(
        old.brier_score - result.brier_score >= CLEARLY_BETTER
        for result, old in zip(new.results, simpler.results, strict=True)
    )


def choose(seasons: Sequence[Sequence[Game]]) -> tuple[Version, list[Version]]:
    """The chosen version, and every version tried."""
    chosen = search("ratings and home court", seasons, START, BASE)
    tried = [chosen]
    for name, changes, extra in (
        ("back-to-back", {}, ("back_to_back",)),
        ("days of rest", {}, ("rest_day",)),
        ("margin of victory", {"margin": True}, ()),
    ):
        names = (*chosen.searched, *extra)
        version = search(f"+ {name}", seasons, replace(chosen.settings, **changes), names)
        tried.append(version)
        if is_clearly_better(version, chosen):
            chosen = version
    return chosen, tried


def _print_table(rows: list[tuple[str, ...]]) -> None:
    widths = [max(len(row[column]) for row in rows) for column in range(len(rows[0]))]
    rows.insert(1, tuple("-" * width for width in widths))
    for row in rows:
        cells = (cell.ljust(width) for cell, width in zip(row, widths, strict=True))
        print("|", " | ".join(cells), "|")


def main(folder: Path = HISTORY_DIR, final: Settings = FINAL_SETTINGS) -> int:
    try:
        seasons = [read_season(season, folder) for season in (WARM_UP_SEASON, *TUNING_SEASONS)]
    except HistoryError as error:
        print(error, file=sys.stderr)
        return 1
    chosen, tried = choose(seasons)
    labels = [season_label(season) for season in TUNING_SEASONS]

    print("Versions (Brier score, lower is better)\n")
    rows = [("Version", *labels, "Average", "Settings")]
    for version in tried:
        scores = (f"{result.brier_score:.4f}" for result in version.results)
        used = [f"{name}={getattr(version.settings, name):g}" for name in version.searched]
        rows.append((version.name, *scores, f"{version.average_brier:.4f}", ", ".join(used)))
    _print_table(rows)
    print(f"\nChosen: {chosen.settings}")
    for name in chosen.edges():
        print(f"WARNING: {name} is at the edge of its search range")

    print("\nAgainst the baselines\n")
    rows = [("", *labels)]
    for text, field, form in (
        ("Scored games", "games", "d"),
        ("Accuracy: bot", "accuracy", ".1%"),
        ("Accuracy: always home", "always_home_accuracy", ".1%"),
        ("Accuracy: better record", "better_record_accuracy", ".1%"),
        ("Brier: bot", "brier_score", ".4f"),
        ("Brier: home win rate", "home_rate_brier_score", ".4f"),
    ):
        rows.append((text, *(format(getattr(result, field), form) for result in chosen.results)))
    _print_table(rows)
    if chosen.settings != final:
        print(f"\nDIFFERENT from FINAL_SETTINGS in app/bot/settings.py: {final}")
        return 1
    print("\nThe same as FINAL_SETTINGS in app/bot/settings.py.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
