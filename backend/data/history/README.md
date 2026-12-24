# Past seasons, and how the bot was tuned

One file per season with every finished game: regular season (`season_type` 2), play-in (5) and
playoffs (3). `counts` is 1 for games in the standings, which leaves out the NBA Cup final. `date` is
US Eastern, teams are ESPN ids. Imported from ESPN with:

```bash
uv run python -m app.bot.history 2022-23 2023-24 2024-25
```

| Season | Games | In the standings | Used for |
|---|---|---|---|
| 2022-23 | 1,320 | 1,230 | Warm-up: starting ratings, not scored |
| 2023-24 | 1,319 | 1,230 | Tuning |
| 2024-25 | 1,321 | 1,230 | Tuning |
| 2025-26 | 1,322 | 1,230 | The test, run once |

Every team has 82 games in the standings in all four seasons. The command above refuses 2025-26: only
the test command, `uv run python -m app.bot.report`, may import it.

## Tuning (2026-12-24)

`uv run python -m app.bot.tune` prints these tables again in about 5 seconds.

Each version adds one idea to the best simpler one, and searches all its settings again. It replaces
the simpler version only if its Brier score is at least 0.0005 lower in **both** seasons, a limit set
before the first search.

| Version | 2023-24 | 2024-25 | Decision |
|---|---|---|---|
| Ratings and home court | 0.2132 | 0.2125 | Start |
| + back-to-back | 0.2104 | 0.2110 | Kept |
| + days of rest | 0.2104 | 0.2109 | Dropped: not clearly better |
| + margin of victory | 0.2094 | 0.2086 | Kept |

Final settings, in `app/bot/settings.py`:

| Setting | Value | Range searched | Meaning |
|---|---|---|---|
| `k` | 20 | 4 to 40 | How much one game can change a rating |
| `home_court` | 40 | 20 to 120 | Points for the home team; about a 56% chance between equal teams |
| `carry_over` | 0.7 | 0.3 to 1 | Share of a rating's distance from average kept for a new season |
| `back_to_back` | 80 | 0 to 100 | Points off for a team that also played the day before |
| `margin` | on | off, on | Bigger wins change ratings more |

No value is at the edge of its range. Around the chosen values the score hardly changes: for example,
`back_to_back` between 50 and 100 stays within 0.0003 in both seasons.

| | 2023-24 | 2024-25 |
|---|---|---|
| Accuracy: bot | 66.7% | 66.9% |
| Accuracy: always home | 54.3% | 54.4% |
| Accuracy: better record | 63.3% | 64.1% |
| Brier: bot | 0.2094 | 0.2086 |
| Brier: always the home win rate | 0.2481 | 0.2481 |

These numbers are a little flattering, because the settings were chosen on these same games. The test
on a season that was not used for tuning is the fair one.

## The test on 2025-26 (2026-12-24)

Run once, after the settings above were committed. The full result is in `data/bot-report.json`.

| | 2025-26 |
|---|---|
| Scored games | 1,230 |
| Accuracy: bot | 68.05% |
| Accuracy: better record | 66.99% |
| Accuracy: always home | 55.45% |
| Brier: bot | 0.2065 |
| Brier: always the home win rate from tuning | 0.2472 |

The bot has a slight lead over picking the better record: 13 more correct picks out of 1,230, which
could be luck. It is clearly better than always picking the home team, and its percentages are better
than always giving the home team the same chance. The settings are not changed because of this result.
