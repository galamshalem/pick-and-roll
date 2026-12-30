"""Facts about the league that don't come from an import."""

from datetime import date
from typing import Literal

Conference = Literal["east", "west"]
Division = Literal["atlantic", "central", "southeast", "northwest", "pacific", "southwest"]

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
# Names that a player's former team can have -> its id today.
FORMER_NAMES = {
    "Charlotte Bobcats": "30",
    "Los Angeles Clippers": "12",
    "New Jersey Nets": "17",
    "New Orleans Hornets": "3",
    "New Orleans/Oklahoma City Hornets": "3",
    "NO/Oklahoma City Hornets": "3",
    "Seattle SuperSonics": "25",
    "Vancouver Grizzlies": "29",
    "Washington Bullets": "27",
}
TEAM_ID_OF_NAME = FORMER_NAMES | {name: team_id for team_id, _, name in TEAMS}
# All-Star and foreign exhibition teams have other ids.
TEAM_IDS = frozenset(team_id for team_id, _, _ in TEAMS)

_DIVISIONS: dict[Conference, dict[Division, tuple[str, ...]]] = {
    "east": {
        "atlantic": ("BKN", "BOS", "NY", "PHI", "TOR"),
        "central": ("CHI", "CLE", "DET", "IND", "MIL"),
        "southeast": ("ATL", "CHA", "MIA", "ORL", "WSH"),
    },
    "west": {
        "northwest": ("DEN", "MIN", "OKC", "POR", "UTAH"),
        "pacific": ("GS", "LAC", "LAL", "PHX", "SAC"),
        "southwest": ("DAL", "HOU", "MEM", "NO", "SA"),
    },
}
_IDS = {abbreviation: team_id for team_id, abbreviation, _ in TEAMS}
# Both by team id.
CONFERENCES: dict[str, Conference] = {
    _IDS[team]: conference
    for conference, divisions in _DIVISIONS.items()
    for teams in divisions.values()
    for team in teams
}
DIVISIONS: dict[str, Division] = {
    _IDS[team]: division
    for divisions in _DIVISIONS.values()
    for division, teams in divisions.items()
    for team in teams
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


def regular_months(season: int) -> list[str]:
    """The months (YYYYMM) of the regular season, October to April."""
    return [f"{season - 1}{month}" for month in (10, 11, 12)] + [
        f"{season}{month:02}" for month in (1, 2, 3, 4)
    ]


def later_months(day: date) -> list[str]:
    """The months of the regular season that come after this day's month, the nearest first.
    Empty in the summer, when the next season isn't known yet."""
    if 7 <= day.month <= 9:
        return []
    return [month for month in regular_months(season_of(day)) if month > f"{day:%Y%m}"]


def season_label(season: int) -> str:
    """2025 -> "2024-25"."""
    return f"{season - 1}-{season % 100:02}"


def parse_season(label: str) -> int:
    """ "2024-25" -> 2025."""
    season = int(label[:4]) + 1 if label[:4].isdecimal() else 0
    if season < 1000 or season_label(season) != label:
        raise ValueError(f"{label!r} is not a season such as 2024-25")
    return season
