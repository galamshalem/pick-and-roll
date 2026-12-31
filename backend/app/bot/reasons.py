"""Puts the parts of a forecast into short sentences."""

from app.bot.model import Forecast

# Differences between two ratings. Against an equal team, 20 is a 53% chance, 60 is 59%, 150 is 70%.
ABOUT_EQUAL = 20
SLIGHTLY = 60
CLEARLY = 150


def picks_home(probability: float) -> bool:
    """An even chance counts as the home team, as in the bot's test."""
    return probability >= 0.5


def _rating(gap: float, better: str) -> str:
    if gap == 0:
        return "The teams have equal Sixth Man ratings."
    if abs(gap) < ABOUT_EQUAL:
        return f"Sixth Man ratings are almost equal, {better} just ahead."
    how = "a slightly" if abs(gap) < SLIGHTLY else "a" if abs(gap) < CLEARLY else "a much"
    return f"{better} have {how} higher Sixth Man rating."


def reasons(forecast: Forecast, home: str, away: str) -> list[str]:
    """Two or three short sentences (they must fit a phone), the part with the most effect first.

    A part that speaks for the team the bot did not pick says so.
    """
    picked_sign = 1 if picks_home(forecast.home_win_probability) else -1

    def teams(value: float) -> tuple[str, str]:
        """The team this part helps, and the other."""
        return (home, away) if value >= 0 else (away, home)

    gap, court, rest = forecast.rating_gap, forecast.home_court, forecast.rest
    parts = [(gap, _rating(gap, teams(gap)[0]))]
    if rest:
        tired = teams(rest)[1]
        # Not "yesterday": the reasons are also read long after the game.
        parts.append((rest, f"{tired} also played the day before."))
    if court:
        parts.append((court, f"{teams(court)[0]} are at home."))
    else:
        parts.append((0, "Neutral court: nobody is at home."))

    def sentence(value: float, text: str) -> str:
        # Nearly equal teams are no argument for either side.
        against = abs(value) >= ABOUT_EQUAL and value * picked_sign < 0
        return f"Against this pick: {text}" if against else text

    parts.sort(key=lambda part: abs(part[0]), reverse=True)
    return [sentence(value, text) for value, text in parts]
