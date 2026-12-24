# Specification spiral

Each turn: **specify** a small part, **build** it, **evaluate** it, then **change the specification** with what
we learned. Entries are written when they happen, and commits are never back-dated.

## Turn 1: the core game (2026-12-24)

**Specify.** Game rules, the API contract and two agents with separate folders. Team pages with player stats
and availability were added to the specification before building began.

**Build.** The backend and frontend agents worked at the same time: accounts, game import, picks and scoring on
one side; login, the Tonight page and My picks on the other.

**Evaluate.** 173 backend and 51 frontend tests pass. The two sides were run together in a browser with sample
data: register, pick and My picks worked.

**What changed in the specification**

| We learned | Change |
|---|---|
| The agents read the rules differently: the backend allowed picks on postponed games, the frontend did not | The contract now says a postponed game takes no new picks until it has a new date |
| ESPN gives a rescheduled game a new id, so picks on the old one would wait forever | The game keeps its first id, and the new event updates it |
| A finished game's win-loss record already includes that game | Records are worked out as they were before the game; the bot must do the same |
| Two ports were used for the backend | Development uses 8200 |
| Sample games never finish | Turn 2 needs a way to end a game in a test |

## Turn 2: team pages and the bot (started 2026-12-24)

### Specify

**Goal.** Before locking a pick, a user can see who is playing and how well. After locking it, they see what the
Sixth Man chose and why.

**Questions to answer**

1. Is the bot better than "always pick the home team" and "always pick the better record"?
2. Do players' stats and availability help someone decide, or are they too much on a phone?
3. Can a user understand why the bot chose a team from its reasons alone?

**Steps.** Each one is built, checked and committed before the next begins.

| Step | Backend agent | Frontend agent | Finished when |
|---|---|---|---|
| 2.1 Team pages | Import rosters, averages and injuries; `/teams` and `/teams/{id}`; offline sample | Team list, team page, links from game cards | A user can go from a game to a team and back without losing the chosen team |
| 2.2 Bot, measured | Import past seasons; ratings; `/bot/report` | Bot report page | The test on 2025-26 has been run once and its result is written here |
| 2.3 Bot, playing | A stored forecast for each upcoming game, with reasons | Check the reveal with real forecasts; say the bot ignores injuries | Every scheduled game with two known teams has a forecast before tip-off |
| 2.4 Evaluate | A safe way to end a sample game in a test | Fixes | An end-to-end test covers pick, game ends, points appear; the questions above are answered |

**Decided in advance**

- The bot's settings are chosen on 2023-24 and 2024-25 only. The result on 2025-26 is reported even if a baseline wins.
- If nobody can read the team table comfortably at 320px, we show fewer numbers instead of smaller text.
- When no injury report has loaded, everyone is "Unknown". We never guess "Available".

### Build, evaluate, change

**2.1 Team pages (2026-12-24): finished.** 244 backend and 72 frontend tests pass. In the browser, with real rosters, a user
can choose a team, open its page and come back with the choice kept. The automatic refresh was run once against the real
feed: 30 rosters, the averages, 108 injuries and 203 games were saved.

| We learned | Change |
|---|---|
| All tests passed, but on a phone the controls filled the first screen and no player was visible | The first player's numbers and availability must be visible without scrolling at 320x720 |
| On a computer the stat headings broke in half | Layout is checked in a browser before a step is finished; tests can't see it |
| An empty or unreadable injury list would make injured players look healthy | A doubtful report is refused, and the last good one stays with its time |
| Season averages can be missing because none were loaded, not because a player hasn't played | The page says "Averages not loaded" in that case, not "No games yet" |
| There are no NBA games on 24 December, so the real "Tonight" page was empty | Demos use the sample data, or a day with games |

Question 2 is only partly answered: the page fits a phone, but no NBA fan has tried it yet.

## Turn 3: leagues and stats (planned)

**Questions to answer:** Is the table fair when people pick a different number of games? Do friends
understand the points without an explanation?
