"""Tests the final settings on the season that was kept apart, and writes the report.

    uv run python -m app.bot.report

Run it only after FINAL_SETTINGS is committed. The season is imported if its file is missing. An
existing report is never replaced by a different one: running this again checks that the same
settings and games still give the same result.
"""

import argparse
import hashlib
import json
import sys
from dataclasses import asdict
from pathlib import Path
from typing import Any

from app.bot.evaluation import evaluate, home_win_rate
from app.bot.history import (
    HISTORY_DIR,
    HistoryError,
    check_totals,
    fetch_season,
    read_season,
    season_path,
    write_season,
)
from app.bot.model import Settings, forecast_games
from app.bot.settings import FINAL_SETTINGS, TEST_SEASON, TUNING_SEASONS, WARM_UP_SEASON
from app.config import DATA_DIR
from app.espn.client import EspnClient, EspnError
from app.nba import season_label

REPORT_PATH = DATA_DIR / "bot-report.json"
DECIMALS = 4


class ReportError(Exception):
    pass


def _setup(settings: Settings, test_season: int) -> dict[str, Any]:
    """Everything that was decided before the test."""
    return {
        "test_season": season_label(test_season),
        "warm_up_season": season_label(WARM_UP_SEASON),
        "tuning_seasons": [season_label(season) for season in TUNING_SEASONS],
        "settings": asdict(settings),
    }


def build_report(settings: Settings, test_season: int, folder: Path) -> dict[str, Any]:
    earlier = (WARM_UP_SEASON, *TUNING_SEASONS)
    if test_season <= max(earlier):
        raise ReportError("The test season must come after every season used for tuning")
    seasons = {season: read_season(season, folder) for season in (*earlier, test_season)}
    games = [game for season in seasons.values() for game in season]
    tested = seasons[test_season]
    forecasts = forecast_games(games, settings)[-len(tested) :]
    home_rate = home_win_rate([game for season in TUNING_SEASONS for game in seasons[season]])
    result = asdict(evaluate(tested, forecasts, home_rate))
    return {
        "report": {
            "season": season_label(test_season),
            **{name: round(value, DECIMALS) for name, value in result.items()},
            "tuned_on": [season_label(season) for season in TUNING_SEASONS],
        },
        "setup": _setup(settings, test_season),
        "home_win_rate_when_tuning": round(home_rate, DECIMALS),
        "files": {
            path.name: hashlib.sha256(path.read_bytes()).hexdigest()
            for path in (season_path(season, folder) for season in seasons)
        },
    }


def run_test(
    client: EspnClient,
    settings: Settings = FINAL_SETTINGS,
    test_season: int = TEST_SEASON,
    folder: Path = HISTORY_DIR,
    report_path: Path = REPORT_PATH,
    allow_incomplete: bool = False,
) -> dict[str, Any]:
    existing = json.loads(report_path.read_text()) if report_path.exists() else None
    # Before anything is opened or computed: other settings may not even see the test season.
    if existing is not None and existing["setup"] != _setup(settings, test_season):
        raise ReportError(
            f"{report_path} was made with other settings. The test is run once: a new version of "
            "the bot needs games that no version has been tested on."
        )
    path = season_path(test_season, folder)
    games = read_season(test_season, folder) if path.exists() else fetch_season(client, test_season)
    problems = check_totals(games)
    if problems and not allow_incomplete:
        raise ReportError(
            "The season is not complete, so nothing was calculated: " + "; ".join(problems)
        )
    if not path.exists():
        write_season(path, games)
    report = build_report(settings, test_season, folder)
    if existing is None:
        report_path.write_text(json.dumps(report, indent=2) + "\n")
    elif existing != report:
        raise ReportError(f"The result is not the same as in {report_path}, which was kept")
    return report


def main(arguments: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m app.bot.report", description="Test the final settings, once."
    )
    parser.add_argument(
        "--allow-incomplete",
        action="store_true",
        help="go on if the season doesn't have exactly 1,230 games, 82 for each team",
    )
    options = parser.parse_args(arguments)
    try:
        report = run_test(EspnClient(), allow_incomplete=options.allow_incomplete)
    except (EspnError, HistoryError, ReportError) as error:
        print(error, file=sys.stderr)
        return 1
    print(json.dumps(report["report"], indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
