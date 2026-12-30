"""One player's career, from four answers of ESPN: the player, bio, and both kinds of stats.

An odd detail, such as an unreadable height, becomes null or is left out. Stats that can't be read
make the whole career fail, because a missing season would give wrong totals and titles.
"""

import logging
import math
import re
from collections.abc import Callable, Iterable
from concurrent.futures import wait
from dataclasses import dataclass
from typing import Any, TypedDict

from app import images
from app.champions import CHAMPIONS
from app.espn.client import EspnClient, EspnError, UnusableAnswer
from app.espn.teams import UNREADABLE
from app.nba import TEAMS, season_label
from app.schemas import (
    Award,
    Career,
    CareerPeriod,
    CareerStats,
    CareerTeam,
    CareerTotals,
    Draft,
    PlayerAverages,
    SeasonLine,
    Title,
)
from app.threads import start_thread

logger = logging.getLogger(__name__)

COLLEGE = "mens-college-basketball"  # the league of an award; the other one is "nba"
REGULAR_SEASON, PLAYOFFS = "2", "3"  # ESPN's season types

THREES = "threePointFieldGoals"

TODAYS_TEAMS = {team_id: (abbreviation, name) for team_id, abbreviation, name in TEAMS}

# The most important first. Others follow in ESPN's order, and college awards come last.
AWARDS = (
    "MVP",
    "Finals MVP",
    "Defensive Player of the Year",
    "All-NBA 1st Team",
    "All-NBA 2nd Team",
    "All-NBA 3rd Team",
    "All-Defensive 1st Team",
    "All-Defensive 2nd Team",
    "Rookie of the Year",
    "Sixth Man of the Year",
    "Most Improved Player",
    "Clutch Player of the Year",
    "NBA Eastern Conference Finals MVP",
    "NBA Western Conference Finals MVP",
    "All-Star MVP",
    "NBA Cup MVP",
    "NBA Cup All-Tournament Team",
    "All-Rookie 1st Team",
    "All-Rookie 2nd Team",
    "Twyman-Stokes Teammate of the Year Award",
)
AWARD_RANKS = {name: rank for rank, name in enumerate(AWARDS)}


@dataclass(frozen=True)
class FetchedCareer:
    career: Career
    # Two of ESPN's answers, for what isn't in a career.
    player: dict[str, Any]
    regular: dict[str, Any]


def fetch_career(client: EspnClient, player_id: str) -> FetchedCareer:
    """From four answers, asked at the same time, or an EspnError."""
    answers = [
        start_thread("player", client.player, player_id),
        start_thread("player", client.player_bio, player_id),
        start_thread("player", client.player_stats, player_id, REGULAR_SEASON),
        start_thread("player", client.player_stats, player_id, PLAYOFFS),
    ]
    wait(answers)  # also after a failure, so the requests of one player never pile up
    player, bio, regular, playoffs = (answer.result() for answer in answers)
    career = parse_career(player_id, player, bio, regular, playoffs)
    return FetchedCareer(career, player, regular)


def parse_career(
    player_id: str,
    player: dict[str, Any],
    bio: dict[str, Any],
    regular: dict[str, Any],
    playoffs: dict[str, Any],
) -> Career:
    try:
        athlete = player["athlete"]
        if str(athlete["id"]) != player_id:
            raise EspnError(f"ESPN sent another player, not {player_id}")
        if _season_type(regular) not in (None, REGULAR_SEASON):
            raise EspnError(f"ESPN sent other stats of player {player_id} than the regular season")
        # Never read regular seasons as playoffs: that would give titles to players without one.
        if _season_type(playoffs) != PLAYOFFS:
            playoffs = {}
        regular_rows, playoff_rows = _Stats(regular), _Stats(playoffs)
        seasons = {year for year, _ in regular_rows.played}
        first = min(seasons | {year for year, _ in playoff_rows.played}, default=None)
        age = athlete.get("age")
        return Career(
            age=age if type(age) is int else None,
            height_inches=_height(athlete.get("displayHeight")),
            weight_pounds=_weight(athlete.get("displayWeight")),
            birthplace=_text(athlete.get("displayBirthPlace")),
            draft=_draft(athlete.get("displayDraft")),
            joined=None if first is None else first - 1,
            seasons_played=len(seasons),
            teams=_teams(bio.get("teamHistory")),
            titles=_titles(playoff_rows.played),
            awards=_awards(bio.get("awards")),
            regular_season=regular_rows.read(),
            playoffs=playoff_rows.read(),
        )
    except UNREADABLE as error:
        raise EspnError(f"Can't read the career of player {player_id}: {error!r}") from error


# Stats


def _season_type(payload: dict[str, Any]) -> str | None:
    """Which stats these are. ESPN leaves it out for a player without any."""
    filters = {item["name"]: item.get("value") for item in payload["filters"]}
    return filters.get("seasontype")


def _number(text: Any) -> float:
    number = float(str(text).replace(",", ""))
    if not math.isfinite(number):
        raise ValueError(f"bad number {text!r}")
    return number


def _optional_count(values: dict[str, str], name: str) -> int | None:
    try:
        return int(_number(values[name]))
    except UNREADABLE:
        return None


def _percentage(per_game: dict[str, str], totals: dict[str, str], kind: str) -> float | None:
    """Null without attempts. Those come from the totals: "0.0" per game can be a few shots."""
    try:
        _, attempts = totals[f"{kind}sMade-{kind}sAttempted"].split("-")
        percentage = _number(per_game[f"{kind}Pct"])
        return percentage if _number(attempts) > 0 and 0 <= percentage <= 100 else None
    except UNREADABLE:
        return None


def _averages(per_game: dict[str, str], totals: dict[str, str]) -> PlayerAverages:
    return PlayerAverages(
        games=int(_number(per_game["gamesPlayed"])),
        minutes=_number(per_game["avgMinutes"]),
        points=_number(per_game["avgPoints"]),
        rebounds=_number(per_game["avgRebounds"]),
        assists=_number(per_game["avgAssists"]),
        steals=_number(per_game["avgSteals"]),
        blocks=_number(per_game["avgBlocks"]),
        field_goal_pct=_percentage(per_game, totals, "fieldGoal"),
        three_point_pct=_percentage(per_game, totals, "threePointFieldGoal"),
        free_throw_pct=_percentage(per_game, totals, "freeThrow"),
    )


class _Stats:
    """One of the two stats answers. Every value is looked up by name, never by position.

    A season with several teams has a row for each and one without a team, for the whole season.
    """

    def __init__(self, payload: dict[str, Any]) -> None:
        self._teams = payload.get("teams") or {}
        self._categories = {item["name"]: item for item in payload.get("categories") or []}
        # (year, team id) of every row with a game, in ESPN's order: oldest first
        self.played: list[tuple[int, str | None]] = []
        self._lines: list[SeasonLine] = []
        if not self._categories:
            return  # never played
        per_game, totals = self._rows("averages"), self._rows("totals")
        for (year, team_id), (slug, values) in per_game.items():
            if _number(values["gamesPlayed"]) < 1:
                continue
            _, sums = totals.get((year, team_id), (slug, {}))
            self.played.append((year, team_id))
            self._lines.append(
                SeasonLine(
                    season=season_label(year),
                    team=self._abbreviation(team_id, slug),
                    averages=_averages(values, sums),
                )
            )

    def _rows(self, category: str) -> dict[tuple[int, str | None], tuple[str, dict[str, str]]]:
        names = self._categories[category]["names"]
        rows = {}
        for row in self._categories[category]["statistics"]:
            key = (int(row["season"]["year"]), row.get("teamId"))
            if key in rows:
                raise ValueError(f"two rows for {key}")
            rows[key] = (str(row.get("teamSlug")), dict(zip(names, row["stats"], strict=True)))
        return rows

    def _abbreviation(self, team_id: str | None, slug: str) -> str | None:
        """The team's own then, such as SEA, which has the same id as OKC."""
        if slug in self._teams:
            return self._teams[slug]["abbreviation"]
        if team_id is None:
            return None
        return TODAYS_TEAMS[team_id][0] if team_id in TODAYS_TEAMS else slug

    def career(self, category: str) -> dict[str, str]:
        found = self._categories.get(category)
        return dict(zip(found["names"], found["totals"], strict=True)) if found else {}

    def read(self) -> CareerStats:
        if not self._lines:
            return CareerStats(averages=None, totals=None, seasons=[])
        per_game, totals = self.career("averages"), self.career("totals")
        more = self.career("miscellaneous")  # some players don't have it
        newest_first = sorted(
            enumerate(self._lines),
            # The whole season before its teams, and the last team of the season first.
            key=lambda item: (item[1].season, item[1].team is None, item[0]),
            reverse=True,
        )
        return CareerStats(
            averages=_averages(per_game, totals),
            totals=CareerTotals(
                games=int(_number(per_game["gamesPlayed"])),
                points=int(_number(totals["points"])),
                rebounds=int(_number(totals["totalRebounds"])),
                assists=int(_number(totals["assists"])),
                steals=int(_number(totals["steals"])),
                blocks=int(_number(totals["blocks"])),
                double_doubles=_optional_count(more, "doubleDouble"),
                triple_doubles=_optional_count(more, "tripleDouble"),
            ),
            seasons=[line for _, line in newest_first],
        )


class LeaderTotals(TypedDict):
    """A career's regular seasons in the stats that have an all-time list (leaders.py)."""

    three_pointers: int
    points: int
    rebounds: int
    assists: int


def parse_leader_totals(player_id: str, regular: dict[str, Any]) -> LeaderTotals:
    try:
        filters = {item["name"]: item.get("value") for item in regular["filters"]}
        if (filters.get("league"), filters.get("seasontype")) != ("nba", REGULAR_SEASON):
            raise ValueError("not the regular seasons of the NBA")
        totals = _Stats(regular).career("totals")
        made, _ = totals[f"{THREES}Made-{THREES}Attempted"].split("-")
        return LeaderTotals(
            three_pointers=int(_number(made)),
            points=int(_number(totals["points"])),
            rebounds=int(_number(totals["totalRebounds"])),
            assists=int(_number(totals["assists"])),
        )
    except UNREADABLE as error:
        raise UnusableAnswer(f"Can't read the totals of player {player_id}: {error!r}") from error


def _titles(playoffs: Iterable[tuple[int, str | None]]) -> list[Title]:
    """He played for the champion in that season's playoffs."""
    years = {year for year, team_id in playoffs if team_id and CHAMPIONS.get(year) == team_id}
    return [
        Title(season=season_label(year), team=TODAYS_TEAMS[CHAMPIONS[year]][1])
        for year in sorted(years, reverse=True)
    ]


# Details


def _text(value: Any) -> str | None:
    return value.strip() or None if isinstance(value, str) else None


def _height(value: Any) -> int | None:
    match = re.fullmatch(r"""(\d+)'\s*(?:(\d+)")?""", str(value).strip())
    return int(match[1]) * 12 + int(match[2] or 0) if match else None


def _weight(value: Any) -> int | None:
    match = re.fullmatch(r"(\d+) lbs", str(value).strip())
    return int(match[1]) if match else None


def _draft(value: Any) -> Draft | None:
    match = re.fullmatch(r"(\d{4}): Rd (\d+), Pk (\d+)(?: \((\w+)\))?", str(value).strip())
    if match is None:
        return None
    return Draft(year=int(match[1]), round=int(match[2]), pick=int(match[3]), team=match[4])


def _readable[Item](what: str, read: Callable[[Any], Item], items: Any) -> list[Item]:
    """The items we can read. One odd entry must not hide the others."""
    found = []
    for item in items if isinstance(items, list) else []:
        try:
            found.append(read(item))
        except UNREADABLE as error:
            logger.warning("Left out %s we can't read: %r", what, error)
    return found


def _newest(period: CareerPeriod) -> tuple[float, int]:
    return (math.inf if period.to is None else period.to, period.from_)


def _period(text: str) -> CareerPeriod:
    """ "2014-2018" or "2025*-CURRENT". The * means in the middle of a season."""
    match = re.fullmatch(r"(\d{4})\*?(?:-(?:(\d{4})\*?|(CURRENT)))?", text.strip())
    if match is None:
        raise ValueError(f"bad period {text!r}")
    start = int(match[1])
    return CareerPeriod(from_=start, to=None if match[3] else int(match[2] or start))


def _teams(history: Any) -> list[CareerTeam]:
    def read(item: Any) -> tuple[str, str, list[CareerPeriod]]:
        periods = _readable("a period", _period, str(item.get("seasons")).split(","))
        return str(item.get("id")), str(item["displayName"]), periods

    # By name too: Seattle has the same id as Oklahoma City.
    teams: dict[tuple[str, str], list[CareerPeriod]] = {}
    for team_id, name, periods in _readable("a former team", read, history):
        teams.setdefault((team_id, name), []).extend(periods)
    result = []
    for (team_id, name), periods in teams.items():
        abbreviation, name_today = TODAYS_TEAMS.get(team_id, (None, None))
        logo_url = images.logo_url(abbreviation) if abbreviation and name == name_today else None
        periods.sort(key=_newest, reverse=True)
        result.append(CareerTeam(name=name, logo_url=logo_url, periods=periods))
    # ESPN's own order is not always right after a trade.
    return sorted(
        result,
        key=lambda team: _newest(team.periods[0]) if team.periods else (0, 0),
        reverse=True,
    )


def _is_college(league: Any, award: str) -> bool:
    if league == COLLEGE:
        return True
    if league != "nba":
        logger.warning("Unknown league %r of the award %r, not marked as college", league, award)
    return False


def _awards(items: Any) -> list[Award]:
    def read(item: Any) -> tuple[str, bool, set[int]]:
        name, years = str(item["name"]), {int(year) for year in item["seasons"]}
        if not years:
            raise ValueError(f"no seasons for {name}")
        return name, _is_college(item.get("league"), name), years

    # College can have an award of the same name.
    awards: dict[tuple[bool, str], set[int]] = {}
    for name, college, years in _readable("an award", read, items):
        awards.setdefault((college, name), set()).update(years)
    return [
        Award(
            name=name,
            college=college,
            seasons=[season_label(year) for year in sorted(years, reverse=True)],
        )
        for (college, name), years in sorted(
            awards.items(),
            key=lambda item: (item[0][0], AWARD_RANKS.get(item[0][1], len(AWARDS))),
        )
    ]
