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

## Turn 2: the bot and team pages (planned)

**Questions to answer:** Is the bot better than "always pick the home team"? Do players' availability and stats
help someone decide, or are they too much on a phone?

## Turn 3: leagues and stats (planned)

**Questions to answer:** Is the table fair when people pick a different number of games? Do friends
understand the points without an explanation?
