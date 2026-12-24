"""Facts about the league that don't come from an import."""

from datetime import date
from typing import Literal

Conference = Literal["east", "west"]

# ESPN's id, abbreviation and name of all 30 teams.
TEAMS = (
    ("1", "ATL", "Atlanta Hawks"),
    ("2", "BOS", "Boston Celtics"),
    ("17", "BKN", "Brooklyn Nets"),
    ("30", "CHA", "Charlotte Hornets"),
    ("4", "CHI", "Chicago Bulls"),
    ("5", "CLE", "Cleveland Cavaliers"),
    ("6", "DAL", "Dallas Mavericks"),
    ("7", "DEN", "Denver Nuggets"),
    ("8", "DET", "Detroit Pistons"),
    ("9", "GS", "Golden State Warriors"),
    ("10", "HOU", "Houston Rockets"),
    ("11", "IND", "Indiana Pacers"),
    ("12", "LAC", "LA Clippers"),
    ("13", "LAL", "Los Angeles Lakers"),
    ("29", "MEM", "Memphis Grizzlies"),
    ("14", "MIA", "Miami Heat"),
    ("15", "MIL", "Milwaukee Bucks"),
    ("16", "MIN", "Minnesota Timberwolves"),
    ("3", "NO", "New Orleans Pelicans"),
    ("18", "NY", "New York Knicks"),
    ("25", "OKC", "Oklahoma City Thunder"),
    ("19", "ORL", "Orlando Magic"),
    ("20", "PHI", "Philadelphia 76ers"),
    ("21", "PHX", "Phoenix Suns"),
    ("22", "POR", "Portland Trail Blazers"),
    ("23", "SAC", "Sacramento Kings"),
    ("24", "SA", "San Antonio Spurs"),
    ("28", "TOR", "Toronto Raptors"),
    ("26", "UTAH", "Utah Jazz"),
    ("27", "WSH", "Washington Wizards"),
)
# All-Star and foreign exhibition teams have other ids.
TEAM_IDS = frozenset(team_id for team_id, _, _ in TEAMS)

_EAST = {
    *("ATL", "BKN", "BOS", "CHA", "CHI", "CLE", "DET", "IND"),
    *("MIA", "MIL", "NY", "ORL", "PHI", "TOR", "WSH"),
}
# By team id.
CONFERENCES: dict[str, Conference] = {
    team_id: "east" if abbreviation in _EAST else "west" for team_id, abbreviation, _ in TEAMS
}


def season_of(day: date) -> int:
    """The season a day belongs to, named by the year it ends. The summer is the past season."""
    return day.year + (day.month >= 10)


def season_months(day: date) -> list[str]:
    """The months (YYYYMM) of the season, from October up to and including this day's month.
    Empty in the summer, when there are no games."""
    if 7 <= day.month <= 9:
        return []
    season = season_of(day)
    months = [(season - 1, month) for month in (10, 11, 12)] + [(season, m) for m in range(1, 7)]
    return [f"{year}{month:02}" for year, month in months if (year, month) <= (day.year, day.month)]


def season_label(season: int) -> str:
    """2025 -> "2024-25"."""
    return f"{season - 1}-{season % 100:02}"


def parse_season(label: str) -> int:
    """ "2024-25" -> 2025."""
    season = int(label[:4]) + 1 if label[:4].isdecimal() else 0
    if season < 1000 or season_label(season) != label:
        raise ValueError(f"{label!r} is not a season such as 2024-25")
    return season
