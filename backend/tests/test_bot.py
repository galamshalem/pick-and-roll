import random
from dataclasses import replace
from datetime import date, timedelta

import pytest

from app.bot.evaluation import better_record_picks_home, evaluate, home_win_rate
from app.bot.model import (
    Forecast,
    Game,
    Ratings,
    Settings,
    forecast_games,
    margin_factor,
    win_probability,
)
from app.bot.settings import FINAL_SETTINGS, TEST_SEASON, TUNING_SEASONS, WARM_UP_SEASON

SIMPLE = Settings(k=20, home_court=0, carry_over=0.5)
DAY = date(2024, 1, 10)


def game(day=0, home="A", away="B", score=(110, 100), season=2024, **fields):
    home_score, away_score = score or (None, None)
    return Game(
        season=season,
        date=DAY + timedelta(days=day),
        home=home,
        away=away,
        home_score=home_score,
        away_score=away_score,
        **fields,
    )


def chances(games, settings=SIMPLE):
    return [forecast.home_win_probability for forecast in forecast_games(games, settings)]


# Ratings and chances, worked out by hand


def test_win_probability():
    assert win_probability(0) == 0.5
    assert win_probability(400) == pytest.approx(10 / 11)
    assert win_probability(-400) == pytest.approx(1 / 11)
    assert win_probability(40) == pytest.approx(0.5573, abs=0.0001)


def test_rating_update():
    # Equal teams: the winner gains 20 * (1 - 0.5) = 10, so the gap is then 20 points.
    first, second, third = forecast_games([game(0), game(5), game(10)], SIMPLE)
    assert first == Forecast(0.5, 0, 0, 0)
    assert second.rating_gap == 20
    assert second.home_win_probability == pytest.approx(0.52875, abs=0.00001)
    # A wins again, as expected, and gains only 20 * (1 - 0.52875) = 9.425.
    assert third.rating_gap == pytest.approx(20 + 2 * 9.425, abs=0.001)


def test_losing_at_home_costs_more_than_an_expected_loss():
    settings = replace(SIMPLE, home_court=40)
    (_, after) = forecast_games([game(0, score=(90, 100)), game(5)], settings)
    assert after.rating_gap == pytest.approx(-2 * 20 * 0.55731, abs=0.001)


def test_margin_factor():
    # (10 + 3) ** 0.8 = 7.7831, divided by 7.5
    assert margin_factor(10, 0) == pytest.approx(1.03775, abs=0.00001)
    assert margin_factor(30, 0) > margin_factor(10, 0)
    assert margin_factor(10, 200) < margin_factor(10, 0) < margin_factor(10, -200)
    settings = replace(SIMPLE, margin=True)
    after = forecast_games([game(0), game(5)], settings)[1]
    assert after.rating_gap == pytest.approx(20 * 1.03775, abs=0.001)


def test_points_only_move_between_teams():
    ratings = Ratings(FINAL_SETTINGS)
    for number in range(50):
        played = game(number, "ABCD"[number % 4], "ABCD"[(number + 1) % 4], (100, 90 + number))
        if played.home_score != played.away_score:
            ratings.start_season(2024)
            ratings.add_result(played, ratings.forecast(played))
    assert sum(ratings.rating(team) for team in "ABCD") == pytest.approx(6000)


def test_home_court_but_not_at_a_neutral_site():
    settings = replace(SIMPLE, home_court=40)
    home, neutral = forecast_games([game(0), game(0, "C", "D", neutral_site=True)], settings)
    assert (home.home_court, home.home_win_probability) == (40, pytest.approx(0.55731, abs=1e-5))
    assert (neutral.home_court, neutral.home_win_probability) == (0, 0.5)


def test_new_season_pulls_ratings_to_the_average():
    games = [game(0), game(300, season=2025, score=None)]
    assert forecast_games(games, SIMPLE)[1].rating_gap == 10  # half of 20
    games = [game(0), game(700, season=2026, score=None)]
    assert forecast_games(games, SIMPLE)[1].rating_gap == 5


# Rest


def test_back_to_back():
    settings = replace(SIMPLE, k=0, back_to_back=80)
    games = [
        game(0, "A", "B"),
        game(1, "A", "C"),  # A played yesterday
        game(2, "D", "A"),  # A again
        game(2, "B", "C"),  # C played yesterday
        game(4, "A", "C"),  # nobody did
        game(5, "A", "C"),  # both did
    ]
    assert [f.rest for f in forecast_games(games, settings)] == [0, -80, 80, 80, 0, 0]


def test_days_of_rest():
    settings = replace(SIMPLE, k=0, rest_day=5)
    games = [
        game(0, "A", "B"),
        game(1, "A", "C"),  # no day off against a first game, which counts as three
        game(3, "A", "B"),  # one day off against two
        game(20, "A", "D"),  # never more than three
    ]
    assert [f.rest for f in forecast_games(games, settings)] == [0, -15, -5, 0]


def test_everybody_is_rested_in_a_new_season():
    settings = replace(SIMPLE, k=0, back_to_back=80)
    assert forecast_games([game(0), game(1, "A", "C", season=2025)], settings)[1].rest == 0


def test_unplayed_game_changes_rest_but_not_ratings():
    settings = replace(SIMPLE, back_to_back=80)
    after = forecast_games([game(0, score=None), game(1, "A", "C", score=None)], settings)[1]
    assert (after.rating_gap, after.rest) == (0, -80)


# No leaks


def random_games(seed=1):
    rng = random.Random(seed)
    games = []
    for season, start in ((2024, 0), (2025, 300)):
        for day in range(40):
            teams = rng.sample("ABCDEFGH", 6)
            for home, away in zip(teams[::2], teams[1::2], strict=True):
                margin = rng.choice([-1, 1]) * rng.randint(1, 30)
                games.append(game(start + day, home, away, (100 + margin, 100), season=season))
    return games


ALL_ON = replace(FINAL_SETTINGS, rest_day=5)


@pytest.mark.parametrize("settings", [SIMPLE, FINAL_SETTINGS, ALL_ON])
def test_results_never_change_forecasts_of_the_same_or_an_earlier_date(settings):
    games = random_games()
    original = forecast_games(games, settings)
    for changed in range(0, len(games), 7):
        day = games[changed].date
        others = list(games)
        others[changed] = replace(games[changed], home_score=1, away_score=200)
        if games[changed].home_won is False:
            others[changed] = replace(games[changed], home_score=200, away_score=1)
        results = forecast_games(others, settings)
        until = sum(g.date <= day for g in games)
        assert results[:until] == original[:until]
        if until < len(games):
            assert results[until:] != original[until:]  # and later ones do use it


@pytest.mark.parametrize("settings", [FINAL_SETTINGS, ALL_ON])
def test_the_future_may_be_missing_or_different(settings):
    games = random_games()
    original = forecast_games(games, settings)
    for cut in (1, 50, 121, 200):
        day = games[cut].date
        known = [g for g in games if g.date < day]
        # Everything from this date on: unplayed, or with other results.
        for scores in ((None, None), (150, 50), (50, 150)):
            future = [
                replace(g, home_score=scores[0], away_score=scores[1])
                for g in games
                if g.date >= day
            ]
            todays = sum(g.date <= day for g in games)
            assert forecast_games(known + future, settings)[:todays] == original[:todays]
        assert forecast_games(known, settings) == original[: len(known)]


def test_order_within_a_date_does_not_matter():
    games = random_games()
    backwards = sorted(reversed(games), key=lambda g: g.date)
    by_game = dict(zip(games, forecast_games(games, FINAL_SETTINGS), strict=True))
    again = dict(zip(backwards, forecast_games(backwards, FINAL_SETTINGS), strict=True))
    assert again == by_game


def test_same_input_same_output():
    assert forecast_games(random_games(), ALL_ON) == forecast_games(random_games(), ALL_ON)


def test_games_out_of_order_are_refused():
    with pytest.raises(ValueError, match="order"):
        forecast_games([game(1), game(0)], SIMPLE)
    with pytest.raises(ValueError, match="order"):
        forecast_games([game(0, season=2025), game(1, season=2024)], SIMPLE)


# Evaluation


def with_chances(*values):
    return [Forecast(value, 0, 0, 0) for value in values]


def test_evaluation_by_hand():
    games = [
        game(0, "A", "B", (110, 100)),  # home won
        game(1, "B", "A", (110, 100)),  # home won, but A had the better record
        game(2, "A", "B", (90, 100)),  # away won; both 1-1
        game(3, "A", "B", (90, 100)),  # away won, and B had the better record
        game(4, "A", "B", (110, 100), counts=False),  # not scored
    ]
    result = evaluate(games, with_chances(0.8, 0.4, 0.5, 0.1, 0.0), home_rate=0.6)
    assert result.games == 4
    assert result.accuracy == 0.5  # right, wrong, wrong (50% means home), right
    assert result.brier_score == pytest.approx((0.04 + 0.36 + 0.25 + 0.01) / 4)
    assert result.always_home_accuracy == 0.5
    assert result.better_record_accuracy == 0.5  # right, wrong, wrong (equal), right
    assert result.home_rate_brier_score == pytest.approx((0.16 + 0.16 + 0.36 + 0.36) / 4)


def test_better_record_is_a_percentage():
    games = [
        game(0, "A", "X"),
        game(1, "A", "X"),
        game(2, "A", "X", (90, 100)),  # A is 2-1
        game(2, "B", "Y"),  # B is 1-0
        game(3, "A", "B"),  # B is better: 100% against 67%
        game(3, "Z", "Y"),  # not played (50%) is better than 0-1
        game(3, "X", "Q"),  # 1-2 is worse than not played
    ]
    assert better_record_picks_home(games)[-3:] == [False, True, False]


def test_records_ignore_the_same_date_and_games_that_do_not_count():
    games = [
        game(0, "A", "B", (90, 100), counts=False),
        game(1, "A", "C", (90, 100)),
        game(1, "A", "B"),
        game(2, "A", "B"),
    ]
    assert better_record_picks_home(games) == [True, True, True, True]
    games[2] = game(1, "D", "B", (90, 100))
    assert better_record_picks_home(games)[3] is False


def test_home_win_rate():
    games = [game(0), game(1), game(2), game(3, score=(90, 100)), game(4, counts=False)]
    assert home_win_rate(games) == 0.75


def test_one_season_at_a_time():
    games = [game(0), game(300, season=2025)]
    with pytest.raises(ValueError, match="one season"):
        evaluate(games, with_chances(0.5, 0.5), 0.5)


def test_seasons_have_one_use_each():
    assert min(TUNING_SEASONS) > WARM_UP_SEASON
    assert max(TUNING_SEASONS) < TEST_SEASON
