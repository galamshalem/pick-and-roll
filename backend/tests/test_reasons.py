import pytest

from app.bot.model import Forecast, win_probability
from app.bot.reasons import reasons
from app.nba import TEAMS

HOME, AWAY = "Boston Celtics", "Miami Heat"


def why(gap, court=40, rest=0):
    return reasons(Forecast(win_probability(gap + court + rest), gap, court, rest), HOME, AWAY)


@pytest.mark.parametrize(
    ("parts", "expected"),
    [
        # The favourite at home
        ((100,), ["Boston Celtics have a higher Sixth Man rating.", "Boston Celtics are at home."]),
        # The home team wins only because it is at home
        (
            (-30,),
            [
                "Boston Celtics are at home.",
                "Against this pick: Miami Heat have a slightly higher Sixth Man rating.",
            ],
        ),
        # The underdog at home
        (
            (-200,),
            [
                "Miami Heat have a much higher Sixth Man rating.",
                "Against this pick: Boston Celtics are at home.",
            ],
        ),
        # Nearly equal ratings, in both directions
        (
            (5,),
            [
                "Boston Celtics are at home.",
                "Sixth Man ratings are almost equal, Boston Celtics just ahead.",
            ],
        ),
        (
            (-5,),
            [
                "Boston Celtics are at home.",
                "Sixth Man ratings are almost equal, Miami Heat just ahead.",
            ],
        ),
        ((0,), ["Boston Celtics are at home.", "The teams have equal Sixth Man ratings."]),
        # Neutral court
        (
            (-70, 0),
            ["Miami Heat have a higher Sixth Man rating.", "Neutral court: nobody is at home."],
        ),
        (
            (-5, 0),
            [
                "Sixth Man ratings are almost equal, Miami Heat just ahead.",
                "Neutral court: nobody is at home.",
            ],
        ),
        # One team played the day before. If both did, the parts cancel out and it isn't mentioned.
        (
            (30, 40, 80),
            [
                "Miami Heat also played the day before.",
                "Boston Celtics are at home.",
                "Boston Celtics have a slightly higher Sixth Man rating.",
            ],
        ),
        (
            (100, 40, -80),
            [
                "Boston Celtics have a higher Sixth Man rating.",
                "Against this pick: Boston Celtics also played the day before.",
                "Boston Celtics are at home.",
            ],
        ),
        # Against the higher-rated team
        (
            (-100, 40, 80),
            [
                "Against this pick: Miami Heat have a higher Sixth Man rating.",
                "Miami Heat also played the day before.",
                "Boston Celtics are at home.",
            ],
        ),
        (
            (30, 40, -80),
            [
                "Boston Celtics also played the day before.",
                "Against this pick: Boston Celtics are at home.",
                "Against this pick: Boston Celtics have a slightly higher Sixth Man rating.",
            ],
        ),
    ],
)
def test_reasons(parts, expected):
    assert why(*parts) == expected


def test_reasons_always_agree_with_the_numbers():
    for gap in range(-300, 301, 7):
        for court in (0, 40):
            for rest in (-80, 0, 80):
                total = gap + court + rest
                picked, other = (HOME, AWAY) if total >= 0 else (AWAY, HOME)
                sentences = why(gap, court, rest)
                assert 2 <= len(sentences) <= 3
                supporting = 0
                for sentence in sentences:
                    against = sentence.startswith("Against this pick: ")
                    text = sentence.removeprefix("Against this pick: ")
                    if text.endswith("just ahead."):
                        assert not against
                        assert (HOME if gap > 0 else AWAY) in text
                        supporting += (HOME if gap > 0 else AWAY) == picked
                        continue
                    if text.startswith("Neutral") or text.startswith("The teams"):
                        continue
                    # Playing the day before speaks for the opponent.
                    helped = picked if text.startswith(picked) else other
                    if "played" in text:
                        helped = other if helped == picked else picked
                    assert against == (helped == other)
                    supporting += not against
                assert supporting >= 1 or total == 0


def test_reasons_are_short_for_every_team():
    for _, _, home in TEAMS:
        for gap, rest in ((-300, 80), (-30, 80), (30, -80), (5, 0), (300, -80)):
            forecast = Forecast(win_probability(gap + 40 + rest), gap, 40, rest)
            for sentence in reasons(forecast, home, home):
                assert len(sentence) <= 82
                assert "point" not in sentence
