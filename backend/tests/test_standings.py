"""The NBA's rules for ties, each with a season that is just large enough for it."""

import random

import pytest

from app.bot.history import read_season
from app.nba import CONFERENCES, DIVISIONS, TEAMS
from app.records import Record, Result
from app.standings import places

ID = {abbreviation: team_id for team_id, abbreviation, _ in TEAMS}


def play(text):
    """ "NY BOS 5": New York beat Boston by 5."""
    winner, loser, margin = text.split()
    return Result(ID[winner], ID[loser], int(margin))


def count(results):
    records = {}
    for result in results:
        for team, won in ((result.winner, True), (result.loser, False)):
            old = records.get(team, Record())
            records[team] = Record(old.wins + won, old.losses + (not won))
    return records


def ranked(games, *teams, records=None):
    """The place of these teams among themselves."""
    results = [play(game) for game in games]
    found = places(records or count(results), results)
    mine = {team: found[ID[team]] for team in teams}
    return {team: 1 + sum(other < place for other in mine.values()) for team, place in mine.items()}


def order(games, *teams):
    ranks = ranked(games, *teams)
    assert sorted(ranks.values()) == list(range(1, len(teams) + 1)), ranks
    return sorted(ranks, key=ranks.get)


# They lead the Atlantic, Central and Southeast, so the tied teams below aren't division winners.
LEADERS = ["BOS SAC 1", "DET SAC 1", "ATL SAC 1"]


def test_divisions():
    assert len(DIVISIONS) == len(CONFERENCES) == 30
    names = list(DIVISIONS.values())
    assert {names.count(name) for name in names} == {5}
    of = {short: DIVISIONS[team_id] for team_id, short, _ in TEAMS}
    assert (of["NY"], of["CHI"], of["MIA"]) == ("atlantic", "central", "southeast")
    assert (of["POR"], of["LAL"], of["SA"]) == ("northwest", "pacific", "southwest")


def test_without_ties_the_percentage_decides():
    assert order(["NY BOS 1", "NY BOS 1", "BOS NY 50"], "BOS", "NY") == ["NY", "BOS"]


# Two teams, rule by rule. In each season the points would say the opposite.


def test_games_against_each_other():
    games = [*LEADERS, "NY CHI 1", "CHI SA 30", "SA NY 30"]
    assert order(games, "NY", "CHI") == ["NY", "CHI"]


def test_a_division_winner():
    games = ["BOS SAC 1", "CHI SA 1", "ATL CHI 9", "NY TOR 9", "SA NY 1"]
    # New York is better in the conference and in points, but Boston won its division.
    assert order(games, "NY", "CHI") == ["CHI", "NY"]


def test_games_against_each_other_go_before_a_division_winner():
    games = ["BOS SAC 1", "NY CHI 1", "CHI SA 1", "SA NY 1"]
    assert order(games, "NY", "CHI") == ["NY", "CHI"]


SAME_CONFERENCE = [*LEADERS, "NY TOR 1", "ATL NY 9"]


def test_the_division():
    games = [*SAME_CONFERENCE, "PHI MIA 9", "BOS PHI 1"]
    assert order(games, "NY", "PHI") == ["NY", "PHI"]


def test_the_division_only_counts_in_the_same_one():
    games = [*SAME_CONFERENCE, "CHI MIA 9", "DET CHI 1"]
    assert order(games, "NY", "CHI") == ["CHI", "NY"]  # by points


EAST_BEST = ["BOS", "PHI", "DET", "CLE", "IND", "ATL", "MIA", "ORL", "CHA", "MIL"]


def test_the_conference():
    """Toronto and Washington are too weak for the rule after this one, and San Antonio isn't."""
    games = [f"{team} SAC 1" for team in EAST_BEST] + ["SAC WSH 1"] * 5
    games += ["NY TOR 1", "SA NY 9", "CHI SA 9", "WSH CHI 1"]
    assert order(games, "NY", "CHI") == ["NY", "CHI"]


def test_teams_that_can_reach_the_postseason():
    """Boston shares the tenth place with the two tied teams. Toronto is below it."""
    games = [f"{team} SAC 1" for team in EAST_BEST]
    games += ["SAC TOR 1"] * 3
    games += ["NY BOS 1", "TOR NY 9", "CHI WSH 9", "ATL CHI 1"]
    assert order(games, "NY", "CHI") == ["NY", "CHI"]


WEST_BEST = ["DAL", "HOU", "MEM", "NO", "SA", "DEN", "MIN", "OKC", "POR", "GS"]
OTHER_CONFERENCE = [
    *(f"{team} WSH 1" for team in [*WEST_BEST, "BOS", "DET", "ATL"]),
    *["DEN UTAH 1"] * 5,
    *("NY DAL 1", "UTAH NY 1", "CHI UTAH 21", "DAL CHI 1"),
]


def test_the_best_teams_of_the_other_conference():
    assert order(OTHER_CONFERENCE, "NY", "CHI") == ["NY", "CHI"]


def test_the_other_conference_is_not_a_rule_for_three():
    games = [*OTHER_CONFERENCE, "MIA DEN 1", "OKC MIA 11"]
    assert order(games, "NY", "CHI", "MIA") == ["CHI", "NY", "MIA"]  # by points


def test_points():
    games = [*LEADERS, "NY SA 5", "SA NY 4", "CHI SA 5", "SA CHI 3"]
    assert order(games, "NY", "CHI") == ["CHI", "NY"]


# More than two


def test_for_three_a_division_winner_goes_first():
    """The opposite order of the rules for two."""
    games = ["BOS SAC 1", "ATL SAC 1", "NY CHI 1", "NY MIA 1", "SA NY 1", "SA NY 1"]
    games += ["CHI SA 1", "MIA SA 1"]
    assert order(games, "NY", "CHI", "MIA") == ["CHI", "NY", "MIA"]


def test_games_among_three():
    games = [*LEADERS, "NY CHI 1", "NY MIA 1", "CHI MIA 1"]
    games += ["SA NY 30", "SA NY 30", "SA CHI 1", "CHI SA 1", "MIA SA 50", "MIA SA 50"]
    assert order(games, "NY", "CHI", "MIA") == ["NY", "CHI", "MIA"]


def test_the_division_for_three():
    games = [*LEADERS, "NY BOS 1", "BOS SAC 1", "BOS SAC 1", "SA NY 40"]
    games += ["PHI SA 9", "SA PHI 8", "TOR SA 9", "SA TOR 1"]
    games += ["BOS PHI 1", "PHI CHI 1", "BOS TOR 1", "TOR CHI 1"]
    # Only New York won in the division, and the other two are then separated by points.
    assert order(games, "NY", "PHI", "TOR") == ["NY", "TOR", "PHI"]


def test_after_a_partial_break_two_start_again():
    """Miami won its division. New York beat Chicago, which only the rules for two look at first."""
    games = ["BOS SAC 1", "DET SAC 1", "MIA SA 1", "SA MIA 1"]
    games += ["NY CHI 1", "SA NY 1", "CHI TOR 30"]
    assert order(games, "MIA", "NY", "CHI") == ["MIA", "NY", "CHI"]


def test_after_a_partial_break_three_start_again():
    """Of four, one won its division. The other three then use the games among those three only."""
    games = ["BOS SAC 1", "DET SAC 1", "MIA NY 1", "MIA NY 1", "SA MIA 1", "SA MIA 1"]
    games += ["NY CHI 1", "NY CLE 1", "CHI CLE 1"]
    games += ["CHI SAC 1", "SA CHI 1", "CLE SAC 90", "CLE SAC 90"]
    assert order(games, "MIA", "NY", "CHI", "CLE") == ["MIA", "NY", "CHI", "CLE"]


def test_a_rule_needs_a_game_of_every_team():
    """Miami played neither of the others, so the game between them can't be used for three."""
    games = [*LEADERS, "NY CHI 1", "SA NY 9", "CHI SA 1", "MIA SA 5", "SA MIA 1"]
    assert order(games, "NY", "CHI", "MIA") == ["MIA", "CHI", "NY"]


# Division winners, and what nothing can separate


def test_a_tie_for_a_division_is_broken_first():
    """New York beat Boston for the Atlantic, so it also goes before Chicago. Boston doesn't."""
    games = ["DET SAC 1", "NY BOS 1", "SA NY 50", "BOS SA 20", "CHI SA 9", "SA CHI 8"]
    assert order(games, "NY", "BOS", "CHI") == ["NY", "BOS", "CHI"]
    assert order(games[:1] + games[4:] + games[1:4], "NY", "CHI") == ["NY", "CHI"]


def test_division_winners_that_can_not_be_separated():
    games = ["DET SAC 1", "BOS SA 5", "SA BOS 5", "PHI SA 5", "SA PHI 5", "CHI SA 40", "SA CHI 1"]
    assert ranked(games, "DET", "BOS", "PHI", "CHI") == {"DET": 1, "BOS": 2, "PHI": 2, "CHI": 4}


def test_before_the_first_game():
    assert set(places({}, []).values()) == {1}


# Real seasons


@pytest.mark.parametrize(
    ("season", "tied"),
    [
        (2023, ["ATL", "TOR"]),
        (2023, ["LAC", "GS"]),
        (2023, ["MIN", "NO"]),
        (2024, ["ORL", "IND", "PHI"]),
        (2024, ["OKC", "DEN"]),
        (2024, ["PHX", "NO"]),
        (2024, ["SAC", "GS"]),
        (2025, ["LAL", "DEN", "LAC"]),
        (2025, ["GS", "MEM"]),
    ],
)
def test_the_real_order_of_teams_with_equal_records(season, tied):
    """How the NBA itself ranked the teams that ended level, before the play-in."""
    results = []
    for game in read_season(season):
        if game.counts:
            margin = game.home_score - game.away_score
            teams = (game.home, game.away) if margin > 0 else (game.away, game.home)
            results.append(Result(*teams, abs(margin)))
    records = count(results)
    assert len({records[ID[team]] for team in tied}) == 1
    found = places(records, results)
    first = found[ID[tied[0]]]
    assert [found[ID[team]] for team in tied] == list(range(first, first + len(tied)))


# Results we can't trust


def test_no_tie_is_broken_when_results_are_missing():
    games = ["NY BOS 1", "BOS SA 1", "SA NY 1"]
    assert ranked(games, "NY", "BOS") == {"NY": 1, "BOS": 2}
    records = count(play(game) for game in games)
    records[ID["LAL"]] = Record(1, 0)  # any team: its opponents' ties need its results too
    assert ranked(games, "NY", "BOS", records=records) == {"NY": 1, "BOS": 1}


@pytest.mark.parametrize("margin", [None, 0, -3])
def test_no_tie_is_broken_without_a_good_score(margin):
    results = [play("NY BOS 1"), play("BOS SA 1"), Result(ID["SA"], ID["NY"], margin)]
    found = places(count(results), results)
    assert found[ID["NY"]] == found[ID["BOS"]]


# The order of the input


@pytest.mark.parametrize("seed", range(40))
def test_the_order_of_the_input_never_matters(seed):
    chance = random.Random(seed)
    teams = [team_id for team_id, _, _ in TEAMS]
    results = [
        Result(*chance.sample(teams, 2), chance.randint(1, 4)) for _ in range(30 * (1 + seed % 8))
    ]
    records = count(results)
    first = places(records, results)
    for _ in range(3):
        chance.shuffle(results)
        shuffled = list(records.items())
        chance.shuffle(shuffled)
        assert places(dict(shuffled), results) == first
    for conference in ("east", "west"):
        its = [team for team in teams if CONFERENCES[team] == conference]
        share = {team: records.get(team, Record()).win_share for team in its}
        for team in its:
            better = sum(share[other] > share[team] for other in its)
            equal = sum(share[other] == share[team] for other in its)
            assert better < first[team] <= better + equal
            assert first[team] == 1 + sum(first[other] < first[team] for other in its)
