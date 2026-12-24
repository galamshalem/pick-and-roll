"""The bot's final settings, and what each season is used for.

Frozen before the test season was opened. Don't change them because of the test's result: a new
version of the bot needs games that no version has been tested on.
"""

from app.bot.model import Settings

WARM_UP_SEASON = 2023  # 2022-23: gives the teams a starting rating; never scored
TUNING_SEASONS = (2024, 2025)  # 2023-24 and 2024-25
TEST_SEASON = 2026  # 2025-26: only `python -m app.bot.report` may open it

# Chosen by `python -m app.bot.tune`. The results are in data/history/README.md.
FINAL_SETTINGS = Settings(
    k=20, home_court=40, carry_over=0.7, back_to_back=80, rest_day=0, margin=True
)
