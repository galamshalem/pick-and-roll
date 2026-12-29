"""Places in a conference: winning percentage first, then the NBA's rules for ties.

The rules, from nba.com/standings (read on Dec 29, 2026). Two teams:
1. winning percentage in the games against each other
2. a division winner, also of another division, goes before a team that isn't one
3. winning percentage in their division, only if both are in the same one
4. winning percentage in their conference
5. winning percentage against the teams of their own conference that can reach the postseason: the
   best 10, and whoever is tied for one of those places
6. the same against the other conference
7. points scored minus points allowed, over all games

More than two teams: 2, then the games among the tied teams, then 3 (only if all are in the same
division), 4, 5 and 7. The first rule that separates any of them puts the better ones above the
others. Those that are still equal start again from the beginning, with the list for two if two
remain. Ties for a division are broken first, and that decides only who won the division.

Where the rules leave something open, or are meant for the end of a season, we chose:
- The NBA draws lots when nothing helps. We don't: those teams share a place.
- While we look for the winner of a division, rule 2 is skipped. If that tie can't be broken, all of
  those teams count as division winners.
- A percentage is used only when every tied team has at least one of those games.
- If our results don't add up to the teams' records, because a part of the season is missing, no tie
  is broken: a shared place is better than a wrong one.
"""

from collections import defaultdict
from collections.abc import Callable, Collection, Iterable, Mapping
from dataclasses import dataclass
from fractions import Fraction

from app.nba import CONFERENCES, DIVISIONS
from app.records import Record, Result

PLAYOFF_PLACES = 10  # with the play-in


@dataclass(frozen=True)
class _Played:
    opponent: str
    margin: int  # below 0 for a loss


# What a rule says about each of the tied teams: more is better. None: it can't be used for them.
Values = Mapping[str, Fraction | int] | None
Rule = Callable[[Collection[str]], Values]


def places(records: Mapping[str, Record], results: Iterable[Result]) -> dict[str, int]:
    """Every team's place in its conference. Teams that can't be separated share one, and the next
    place is skipped (1, 2, 2, 4)."""
    found = {}
    season = _Season(records, results)
    for conference in set(CONFERENCES.values()):
        place = 1
        for group in season.conference(conference):
            found.update(dict.fromkeys(group, place))
            place += len(group)
    return found


class _Season:
    def __init__(self, records: Mapping[str, Record], results: Iterable[Result]) -> None:
        self._records = {team: records.get(team, Record()) for team in CONFERENCES}
        self._games: dict[str, list[_Played]] = defaultdict(list)
        has_all_margins = True
        for result in results:
            # A missing score, or one that disagrees with the winner.
            if result.margin is None or result.margin <= 0:
                has_all_margins = False
                continue
            self._games[result.winner].append(_Played(result.loser, result.margin))
            self._games[result.loser].append(_Played(result.winner, -result.margin))
        self._can_break_ties = has_all_margins and all(
            record == self._count(team) for team, record in self._records.items()
        )
        self._eligible = {
            conference: self._best_ten(conference) for conference in set(CONFERENCES.values())
        }
        self._division_winners: set[str] = set()
        if self._can_break_ties:
            self._division_winners = {
                team for division in set(DIVISIONS.values()) for team in self._winners(division)
            }

    def conference(self, conference: str) -> list[list[str]]:
        """The teams from the first place to the last, those that share a place together."""
        teams = [team for team, its in CONFERENCES.items() if its == conference]
        return [
            group for tied in self._by_percentage(teams) for group in self._break(tied, self._won)
        ]

    def _count(self, team: str) -> Record:
        wins = sum(game.margin > 0 for game in self._games[team])
        return Record(wins, len(self._games[team]) - wins)

    def _by_percentage(self, teams: Collection[str]) -> list[list[str]]:
        return _groups({team: self._records[team].win_share for team in teams})

    def _best_ten(self, conference: str) -> set[str]:
        shares = {
            team: self._records[team].win_share
            for team, its in CONFERENCES.items()
            if its == conference
        }
        tenth = sorted(shares.values(), reverse=True)[PLAYOFF_PLACES - 1]
        return {team for team, share in shares.items() if share >= tenth}

    def _winners(self, division: str) -> list[str]:
        teams = [team for team, its in DIVISIONS.items() if its == division]
        return self._break(self._by_percentage(teams)[0], lambda _tied: None)[0]

    def _break(self, tied: list[str], division_winner: Rule) -> list[list[str]]:
        if len(tied) == 1 or not self._can_break_ties:
            return [tied]
        for rule in self._rules(len(tied), division_winner):
            values = rule(tied)
            if values is not None and len(groups := _groups(values)) > 1:
                return [rest for group in groups for rest in self._break(group, division_winner)]
        return [tied]

    def _rules(self, count: int, division_winner: Rule) -> list[Rule]:
        if count == 2:
            first = [self._each_other, division_winner]
            other_conference = [self._other_conference_eligible]
        else:
            first = [division_winner, self._each_other]
            other_conference = []
        return [
            *first,
            self._own_division,
            self._own_conference,
            self._own_conference_eligible,
            *other_conference,
            self._points,
        ]

    # The rules

    def _won(self, tied: Collection[str]) -> Values:
        return {team: int(team in self._division_winners) for team in tied}

    def _each_other(self, tied: Collection[str]) -> Values:
        return self._share(tied, lambda _team, opponent: opponent in tied)

    def _own_division(self, tied: Collection[str]) -> Values:
        if len({DIVISIONS[team] for team in tied}) > 1:
            return None
        return self._share(tied, lambda team, opponent: DIVISIONS[opponent] == DIVISIONS[team])

    def _own_conference(self, tied: Collection[str]) -> Values:
        return self._share(tied, lambda team, opponent: CONFERENCES[opponent] == CONFERENCES[team])

    def _own_conference_eligible(self, tied: Collection[str]) -> Values:
        return self._share(
            tied, lambda team, opponent: opponent in self._eligible[CONFERENCES[team]]
        )

    def _other_conference_eligible(self, tied: Collection[str]) -> Values:
        return self._share(
            tied,
            lambda team, opponent: (
                CONFERENCES[opponent] != CONFERENCES[team]
                and opponent in self._eligible[CONFERENCES[opponent]]
            ),
        )

    def _points(self, tied: Collection[str]) -> Values:
        return {team: sum(game.margin for game in self._games[team]) for team in tied}

    def _share(self, tied: Collection[str], counts: Callable[[str, str], bool]) -> Values:
        """The winning percentage in the games that count, by (team, opponent)."""
        shares = {}
        for team in tied:
            won = [game.margin > 0 for game in self._games[team] if counts(team, game.opponent)]
            if not won:
                return None
            shares[team] = Fraction(sum(won), len(won))
        return shares


def _groups(values: Mapping[str, Fraction | int]) -> list[list[str]]:
    """Teams with the same value together, the highest first."""
    return [
        [team for team, its in values.items() if its == value]
        for value in sorted(set(values.values()), reverse=True)
    ]
