"""Past seasons, one small file each, and the command that imports them.

uv run python -m app.bot.history 2022-23 2023-24 2024-25
"""

import argparse
import csv
import sys
import time
from collections import Counter
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import UTC, date, datetime
from pathlib import Path

from app.bot.model import Game
from app.bot.settings import TEST_SEASON
from app.clock import eastern_date
from app.config import DATA_DIR
from app.espn.client import EspnClient, EspnError
from app.espn.scoreboard import GameData, parse_scoreboard
from app.nba import TEAM_IDS, parse_season, season_label

HISTORY_DIR = DATA_DIR / "history"
PAUSE_SECONDS = 1
GAMES_PER_SEASON = 1230
GAMES_PER_TEAM = 82
COLUMNS = (
    "date",
    "tipoff_at",
    "home",
    "away",
    "home_score",
    "away_score",
    "neutral_site",
    "counts",
    "season_type",
)


class HistoryError(Exception):
    pass


@dataclass(frozen=True)
class PlayedGame(Game):
    tipoff_at: datetime = datetime.min
    season_type: int = 2


def season_path(season: int, folder: Path = HISTORY_DIR) -> Path:
    return folder / f"{season_label(season)}.csv"


def write_season(path: Path, games: Iterable[PlayedGame]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", newline="") as file:
        writer = csv.writer(file, lineterminator="\n")
        writer.writerow(COLUMNS)
        for game in games:
            writer.writerow(
                (
                    game.date,
                    f"{game.tipoff_at:%Y-%m-%dT%H:%MZ}",
                    game.home,
                    game.away,
                    game.home_score,
                    game.away_score,
                    int(game.neutral_site),
                    int(game.counts),
                    game.season_type,
                )
            )


def read_season(season: int, folder: Path = HISTORY_DIR) -> list[PlayedGame]:
    path = season_path(season, folder)
    if not path.exists():
        raise HistoryError(f"{path} is missing. Import the season first.")
    with path.open(newline="") as file:
        return [
            PlayedGame(
                season=season,
                date=date.fromisoformat(row["date"]),
                home=row["home"],
                away=row["away"],
                neutral_site=row["neutral_site"] == "1",
                counts=row["counts"] == "1",
                home_score=int(row["home_score"]),
                away_score=int(row["away_score"]),
                tipoff_at=datetime.fromisoformat(row["tipoff_at"]),
                season_type=int(row["season_type"]),
            )
            for row in csv.DictReader(file)
        ]


def _played_game(data: GameData) -> PlayedGame:
    scores = (data.home.score, data.away.score)
    if None in scores or (data.winner == "home") != (scores[0] > scores[1]):
        raise HistoryError(f"The score and winner of game {data.espn_id} disagree")
    return PlayedGame(
        season=data.season,
        date=eastern_date(data.tipoff_at),
        home=data.home.id,
        away=data.away.id,
        neutral_site=data.neutral_site,
        counts=data.counts_for_record,
        home_score=scores[0],
        away_score=scores[1],
        tipoff_at=data.tipoff_at.astimezone(UTC),
        season_type=data.season_type,
    )


def fetch_season(client: EspnClient, season: int) -> list[PlayedGame]:
    """Every finished game from October to June, in order of tip-off."""
    months = [f"{season - 1}{month}" for month in (10, 11, 12)]
    months += [f"{season}{month:02}" for month in range(1, 7)]
    found: dict[str, GameData] = {}
    for number, month in enumerate(months):
        if number:
            time.sleep(PAUSE_SECONDS)
        for game in parse_scoreboard(client.scoreboard(month)):
            if game.season == season and game.status == "final":
                found[game.espn_id] = game
    ordered = sorted(found.values(), key=lambda game: (game.tipoff_at, game.espn_id))
    return [_played_game(game) for game in ordered]


def check_totals(games: Iterable[Game]) -> list[str]:
    """What is different from a complete regular season."""
    counted = [game for game in games if game.counts]
    problems = []
    if len(counted) != GAMES_PER_SEASON:
        problems.append(f"{len(counted)} regular-season games, not {GAMES_PER_SEASON}")
    per_team = Counter(team for game in counted for team in (game.home, game.away))
    problems += [
        f"team {team} has {per_team[team]} games, not {GAMES_PER_TEAM}"
        for team in sorted(TEAM_IDS, key=int)
        if per_team[team] != GAMES_PER_TEAM
    ]
    return problems


def _tuning_season(label: str) -> int:
    try:
        season = parse_season(label)
    except ValueError as error:
        raise argparse.ArgumentTypeError(str(error)) from None
    if season == TEST_SEASON:
        raise argparse.ArgumentTypeError(
            f"{label} is the test season; only `python -m app.bot.report` may import it"
        )
    return season


def main(
    arguments: list[str] | None = None,
    client: EspnClient | None = None,
    folder: Path = HISTORY_DIR,
) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m app.bot.history", description="Import past seasons from ESPN."
    )
    parser.add_argument("seasons", nargs="+", type=_tuning_season, metavar="YYYY-YY")
    failed = False
    for season in parser.parse_args(arguments).seasons:
        try:
            games = fetch_season(client or EspnClient(), season)
        except (EspnError, HistoryError) as error:
            print(f"{season_label(season)}: {error}", file=sys.stderr)
            failed = True
            continue
        write_season(season_path(season, folder), games)
        print(f"{season_label(season)}: {len(games)} games, {sum(g.counts for g in games)} counted")
        for problem in check_totals(games):
            print(f"  Different: {problem}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
