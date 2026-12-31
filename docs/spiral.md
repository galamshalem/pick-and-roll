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

### Step 2.2 in detail: how the bot is measured (decided 2026-12-24, before building)

| Season | Used for |
|---|---|
| 2022-23 | Warm-up only: gives every team a starting rating. Not scored |
| 2023-24 and 2024-25 | Choosing the bot's settings |
| 2025-26 | The test, run once, after the settings are committed |

- Scored games are the regular-season games that count in the standings. Playoff games and the NBA Cup final update the
  ratings but are not scored.
- Each forecast uses only games that tipped off on an earlier US Eastern date.
- **Accuracy:** how often the side with the higher chance won. An exact 50% counts as picking the home team.
- **Brier score:** the average squared distance between the chance given and what happened. Lower is better; always saying
  50% gives 0.25.
- **Baselines:** always the home team; the better record before the game (equal records: the home team); and for the
  Brier score, always giving the home team its win rate from the two tuning seasons.
- "Better record" means win percentage from earlier dates; a team that hasn't played counts as 50%.
- Between two versions of the bot, the simpler one is kept unless the other has a clearly better Brier score in both
  tuning seasons.
- A gap in accuracy is called slight, and possibly luck, when it is smaller than 2 times the square root of 30% of the
  games: about 38 games in a full season. This assumes that two ways of picking differ on 30% of games. A Brier gap under
  0.005 is slight. Both limits were fixed before the test was run.
- If the bot loses to a baseline on 2025-26, that is the result we report. The settings are not changed afterwards to
  improve it. Any later version needs a new, unused set of games: the current season from that day on.

**Settings locked (2026-12-24), before the test.** Ratings with margin of victory, home court and back-to-back games. A version
was kept only if its Brier score was at least 0.0005 lower in both tuning seasons; days of rest were dropped for that
reason. On the tuning seasons the bot picked 66.7% and 66.9% right, against 63.3% and 64.1% for the better record. Those
numbers flatter the bot, because it was tuned on the same games. The main agent recalculated them with separately written
code and got the same results.

**A limit of this test.** In turn 1, before the rule not to look at 2025-26 existed, the backend agent downloaded three months
of that season to check the import, and saw some results. It also chose which ideas and ranges to try. The settings
themselves came from an automatic search on the older seasons, and that data was not used. So the test season was unused
for tuning, but not completely unseen.

**2.2 The bot, measured (2026-12-24): finished.** The test was run once, after the settings were committed and pushed.

| 2025-26, 1,230 games | Correct | Accuracy |
|---|---|---|
| The bot | 837 | 68.0% |
| Always the better record | 824 | 67.0% |
| Always the home team | 682 | 55.4% |

Brier score: 0.2065 for the bot, 0.2472 for always giving the home team its usual win rate. A separately written calculation
gave the same numbers.

**Answer to question 1.** The bot is better than always picking the home team. It is only slightly ahead of the better
record: 13 more correct picks, below our limit of about 38, so this could be luck.

| We learned | Change |
|---|---|
| "Always the better record" is hard to beat | The page shows it next to the bot, and says when a gap could be luck |
| How to call a small gap has to be decided before the result is known | The limits were committed before the test |
| A rule against looking at the test data must exist before the first download | The exposure in turn 1 is written down above; any later version is tested only on new games |
| Playing two days in a row helped the forecasts in both seasons, more days of rest did not | The bot and its description use back-to-back games only |

### Step 2.3 in detail: the bot plays (decided 2026-12-24, before building)

- The bot uses the locked settings, all past seasons in `backend/data/history/`, and this season's results.
- **When.** A forecast is made on the game's own US Eastern date, once every game of earlier dates is finished, postponed or
  cancelled. That is the information it had in the test. If an earlier game is still unresolved one hour before tip-off,
  the forecast is made without it.
- **Once.** A forecast is saved before tip-off and never changed or added later. If the app was off, the game has no forecast.
  A postponed game keeps the forecast it had.
- **Only with complete history.** If part of this season's results could not be loaded, the bot makes no forecast. A missing
  forecast is better than a wrong one.
- **Picking early.** Someone who locks a pick for a later day sees "The Sixth Man picks on game day", and the forecast appears
  then. The upset bonus works the same way.
- **Reasons.** Two or three short sentences made from the parts of the calculation, the most important first. They must
  agree with the numbers, and also say what speaks for the other team when that matters.
- **Sample data** has forecasts calculated the same way for the real games it was made from.

**2.3 The bot, playing (2026-12-24): built; its first real game day is 25 December.** 360 backend and 115 frontend tests pass. With
the season's real results and the clock set to Christmas morning, the bot made a forecast for each of the five games.
Separately written code gave the same five chances. In the browser, with sample data, the forecast appeared after locking a
pick and stayed hidden for the other games.

| Christmas games, calculated in advance as a check | Bot's pick | Chance |
|---|---|---|
| San Antonio at New York | San Antonio | 65% |
| Miami at Boston | Boston | 75% |
| Philadelphia at LA Lakers | LA Lakers | 72% |
| Oklahoma City at Minnesota | Minnesota | 61% |
| Denver at Golden State | Denver | 58% |

| We learned | Change |
|---|---|
| Three full sentences of reasons filled a phone screen | Each reason is one short sentence, at most 72 characters |
| "Yesterday" is wrong when somebody reads the reason days later | It says "the day before" |
| A chance of 39.6% was shown as 40%, which made the upset bonus look like a mistake | Decimals are shown where rounding would mislead |
| The app can't tell "not yet" from "never" for a missing forecast | Accepted for now; the message changes at tip-off |

**Still open for 2.4:** see the bot make its picks by itself on a real game day, end a game in a test, and ask an NBA fan
questions 2 and 3.

### Step 2.5: new look (decided 2026-12-24, before building)

After using the app, its owner asked for a look closer to an NBA broadcast. Three floors, four accent colors and four logos were
drawn first; the choice was honey parquet, neon orange, and a P whose bowl is a basketball.

- **Floor.** A honey parquet drawn in code, with painted court lines, behind every page. Text sits on solid panels or cards,
  never directly on the wood.
- **Accent.** Neon orange `#ff8a00`, with dark text on it. Orange text on white would be hard to read, so text uses a darker shade.
- **Team logos** in a circle on the left of each team, and **player photos** in a circle on the left of each name.
- **Image rights.** Logos and photos belong to the NBA, its teams and the photographers. The app links to them at ESPN and the
  repository holds no copies. The README says that the project is not connected to the NBA. If an image doesn't load, the
  abbreviation or initials appear.

Finished when: contrast is at least 4.5:1 for text, nothing scrolls sideways at 320px, and every page works without the images.

**2.5 New look (2026-12-24): done.** 360 backend and 146 frontend tests pass. Checked in the browser with real logos and photos at
1280px and 320px: no sideways scroll. Lowest measured text contrast: 5.02:1.

| We learned | Change |
|---|---|
| The chosen logo looked like a small flag at header size | The ball sits inside a full white P |
| The painted key showed as a stray green strip between title and cards | The key is white lines only |
| The "Availability" heading was out of line, which no test noticed | Aligned with its column |

### Step 2.6: small game boxes and player search (decided 2026-12-24, before building)

Asked for by the owner after using the new look; the versions were drawn first.

- **Name.** The "&" in the app's name becomes a plain, clear white one. The old one looked like an "8".
- **Game boxes.** A day shows one small box per game: each team's logo, name and record, and one line with the time or score and
  whether I picked. Pressing a box opens the game's own page, with everything the big card had. The box never hints at the bot's
  pick.
- **Player search** by name on every team page.

Finished when: a user can see which games still need a pick without opening any, picking works on the game page, the back button
returns to the same box, and nothing scrolls sideways at 320px.

**2.6 Small game boxes and player search (2026-12-24): done.** 193 frontend tests pass; the backend didn't change. Checked in the
browser at 1280, 375 and 320px. A game that still needs a pick has a border and a "Not picked" label, and going back from a game
returns to the same box. The API's answer for a game without a pick holds no forecast.

| We learned | Change |
|---|---|
| Two boxes side by side at 320px would make team names unreadable | One per row there, two from 360px |
| The game page looked unfinished on a wide screen, with the card on the left | One centered column |

### Step 2.4 in detail: from pick to points (decided 2026-12-24, before building)

- **Ending a game.** `uv run python -m app.sample start|finish GAME_ID AWAY_SCORE HOME_SCORE` changes one sample game. It is a
  command and not an API route, so nobody can end a game over the network, and it refuses a database without the sample mark.
- **The test** runs the real backend and the built frontend in a real browser, on its own ports and a new temporary database.
- **What it must show.** A new user registers, picks, sees the bot only after locking, can't pick again or after the start, and
  gets the right points after the games end: a normal win, an upset, a streak and a wrong pick. The expected points are written
  in the test as numbers from PLAN.md, not calculated by the app's own code.
- **Proof that it works.** The test must fail when the scoring or the reveal is broken on purpose.
- The part with real games is checked by hand on the first real game day, 25 December.

**2.4 From pick to points (2026-12-24): the automatic part is done.** 392 backend, 193 frontend and 3 end-to-end tests pass; the
end-to-end run takes 13 seconds and needs no internet. Seven picks give 74 points, as worked out by hand from PLAN.md. Four
faults were put in on purpose, in copies or for a moment, and the test failed each time: no upset bonus, no streak bonus, the
bot always visible, and a page wider than a phone.

| We learned | Change |
|---|---|
| Loading the sample again puts finished sample games back to scheduled | Documented; it only concerns sample data |
| My picks shows points per game but no total | Belongs to the statistics of turn 3 |

**Still open:** the bot picking by itself on a real game day (25 December), and an NBA fan's answers to questions 2 and 3.

### Step 2.7: the owner's notes after playing (decided 2026-12-24, before building)

| Note | Change |
|---|---|
| "An arrow that takes me back to tonight" | An arrow button on every page except Tonight itself |
| "An arrow back to the game I'm looking at" after opening players and injuries | The same kind of button, "Back to SA at NY", first in line on the team page |
| "The Sixth Man in a lighter orange" | The bot's panel, tags and chart use a light orange with dark text; neon orange stays for my own actions |
| "Players & injuries under each team's record" | One link under each team's record, instead of a separate section at the bottom |
| "The number of points I accumulated in My picks" | A total over all picks, calculated by the server because the page shows 20 at a time |

**2.7 The owner's notes (2026-12-24): done.** 396 backend, 201 frontend and 3 end-to-end tests pass, and all five changes were
checked in the browser at 1280 and 320px. The end-to-end test now reads the total of 74 points from the page.

| We learned | Change |
|---|---|
| The total first replaced the title "My picks", which nobody had asked for | Title and total stand side by side |
| Two shades of orange differ mostly in lightness (contrast 1.5:1) | The bot's parts also have a dark outline and a label |

### Step 2.8: labels instead of the circle (decided 2026-12-24, before building)

The owner doesn't like the hand-drawn circle around the picked team. It goes away everywhere. A small label to the right of the
team says "Your pick", and another says "Sixth Man", in My picks and on the game page.

**2.8 Labels instead of the circle (2026-12-24): done.** 209 frontend and 5 end-to-end tests pass; checked in the browser at 1280 and
320px. A new test checks that nothing on the page moves when a team is chosen.

### Step 2.9: log in with an email address (decided 2026-12-24, before building)

The owner asked for email and password instead of username and password.

- Registering asks for an email address, a username and a password. The username stays because leagues show it to friends.
- Logging in asks for the email address and password only.
- The address is private: only its owner's own account answer contains it. The app never sends email, so it isn't confirmed, and a
  forgotten password can't be reset. The form says so where it matters.
- Existing databases keep working. An account from before this change has no address and can't log in; only a test account in
  the sample data is affected.

**2.9 Log in with an email address (2026-12-24): done.** 434 backend, 222 frontend and 6 end-to-end tests pass. The main agent
upgraded a copy of the sample database: its account, picks and games all stayed, and registering and logging in by email worked.
How each password manager saves a new account was not tested.

### Step 2.10: account page (decided 2026-12-24, before building)

The owner couldn't find their account information: only the username was shown, and not on phones.

- A new page, `/account`, opens from the username in the header, also on phones. It shows the username, email address, the day the
  account was made, total points, number of picks, and Log out. Nothing there can be edited except the password.
- Changing the password asks for the current one. It keeps this browser logged in and logs out every other one. A wrong current
  password is a 400, not a 401, because a 401 would end the session.
- It isn't a password reset: whoever forgets the current password still can't get in.

**2.10 Account page (2026-12-24): done.** 449 backend, 234 frontend and 7 end-to-end tests pass; checked in the browser at 1280 and
320px. The end-to-end test changes a password with two browsers open: the first stays logged in and the second is logged out.
Building it also showed that a login already under way during a password change could have survived it; that is closed.

### Step 2.11: which games are these, and are they open? (decided 2026-12-24, before building)

The owner opened Spurs at Knicks in the sample version, took it for tomorrow's real game, and couldn't pick. The sample had moved it
to today and its tip-off had passed. Nothing on the page said that, and "Lock in" stayed there even after the server refused the pick.

- With sample data, every page shows a "Sample games" sign that says these are real games moved to the days around today. The login and
  registration pages show it too, because the sample version has its own accounts.
- The server says whether a game is open for picks. When it isn't, the page shows "Picks are closed" instead of the form. A page left
  open past tip-off, and a refused pick, both lead there without a reload.

**2.11 Sample sign and closed games (2026-12-24): done.** 461 backend, 260 frontend and 7 end-to-end tests pass; checked in the browser
at 1280 and 320px. The backend uses one rule both for accepting a pick and for telling the page that a game is open. We learned that
a demo version must say that it is one: its owner mistook it for the real thing. The main agent also started the real version with
an empty throwaway database, and it accepted a pick for Christmas Day.

### Step 2.12: one arrow on the game page (2026-12-24): done

The owner chose one way back from a game: to the game's own day. "Tonight" is gone there, except for one of tonight's games, whose day
it is. The menu still has Tonight. 260 frontend and 7 end-to-end tests pass, after one of them was updated for the new rule.

### Step 2.13: East and West (decided 2026-12-24, before building)

The owner wants the Teams page in two columns, East and West, each in the order of the teams' results.

- Each conference is ordered by winning percentage, best first. The order follows every finished game, so it changes at least daily.
- Teams with the same percentage share a place and stand in alphabetical order. The NBA breaks such ties with more rules (games between
  the two teams, divisions). We don't, and the page says so, so nobody takes it for the official table.
- Both columns stay side by side on phones, with the short team name there. Searching keeps each team's real place.

**2.13 East and West (2026-12-24): done.** 466 backend, 265 frontend and 9 end-to-end tests pass. The main agent checked the page at 1280
and 320px with the real standings, on a copy of the database. The rule for ties already matters: Chicago and Indiana share 9th place
in the East (13-17), and Golden State and Phoenix share 10th in the West (15-15).

### Step 2.14: one arrow on team pages too (2026-12-24): done

The owner asked for the same on a team page opened from a game: only the arrow back to that game. The Sixth Man's page follows the same
rule. A page opened from the menu or the Teams list keeps "Tonight". This replaces the two arrows of step 2.7. All 265 frontend and 9
end-to-end tests pass.

### Step 2.15: injuries just before a game (2026-12-24): done

Teams often say shortly before tip-off who plays, and picks close at tip-off. So the injury list is now asked for every 5 minutes while
any game starts within the hour, and every 15 minutes otherwise. After a failure in that hour the next try comes within 5 minutes too.
471 backend tests pass; the new ones fail without the rule.

### Step 2.16: playoffs, play-in, out (decided 2026-12-24, before building)

The owner wants dividers in the East and West table. By the NBA's rule, places 1 to 6 go to the playoffs, 7 to 10 to the play-in, and
11 to 15 are out. The group follows the place that the row shows. So teams that share 10th place are all in the play-in, even if that
makes five, because we don't use the NBA's tie-break rules and can't say who would miss it. Before the season's first results there
are no dividers, because everybody shares first place.

**2.16 Playoffs, play-in, out (2026-12-24): done.** 269 frontend and 9 end-to-end tests pass; checked at 1280 and 320px with the real
standings, on a copy of the database. The rule for ties matters today: Golden State and Phoenix share 10th in the West, so its
play-in shows five teams.

### Step 2.17: player pages (decided 2026-12-24, before building)

The owner wants to press a player's name or picture and see everything about him: all his stats, the year he joined the league, his
seasons, his teams with years, titles and big awards.

- **Source:** ESPN has all of it except championships. Its award list also leaves out All-Star selections, and the page says so.
- **Titles** are worked out: a player has one when he played for that season's champion in the playoffs. Tried on 12 players, this gave
  the right titles for LeBron James (4), Stephen Curry (4), Kevin Durant (2), Jrue Holiday (2) and Kentavious Caldwell-Pope (2).
  A player who was on the champion's roster but didn't play in its playoffs doesn't get one here. The page states the rule.
- **Champions 2004 to 2026** are a fixed list in the repository, read from the last Finals game of each year. The oldest current player
  joined in 2003, so nothing earlier is needed.
- **Seasons played** counts seasons with at least one game. ESPN's "10th season" also counts years a player missed.
- **When it is fetched:** on the first visit to a player, then kept for 12 hours. 530 players in the background would be too many
  requests. If ESPN doesn't answer, the saved copy is shown; without one, the page still shows what we know and says the rest is missing.

**2.17 Player pages (2026-12-24): done.** 530 backend, 290 frontend and 10 end-to-end tests pass. Tried with six real players on a
copy of the database, at 1280 and 320px: a first visit took under a second. Added while building: ESPN mixes college awards into
its list, so the contract marks them and the page shows them apart.

**Every June** the new champion must be added to `backend/app/champions.py`.

### Step 2.18: from a team back to all teams (2026-12-24): done

The owner wanted one arrow on a team page opened from Teams, and it should lead to all teams, not to Tonight. A team opened from a game
keeps its arrow back to the game.

### Step 2.19: "Tonight" is now "Vote" (2026-12-24): done

The owner renamed the games page, because voting is what you do there: in the menu, the title and the arrow. Sentences such as "Pick
tonight's games" stay, and so do the older notes above that call the page Tonight.

### The first real game day (2026-12-25): the bot and the first result checked

- **The bot picked by itself.** All five forecasts were saved at 08:49 Israel time, about ten hours before the first tip-off. They are
  the same five picks and chances that were calculated in advance in step 2.3.
- **The first result:** San Antonio 93, New York 91. The app had the same score as ESPN. The owner picked San Antonio and got 10
  points. The bot gave San Antonio 65%, so there is no upset bonus.
- **The pages:** nine pages at 1280 and 320px, on a copy of the database, without errors. 530 backend, 290 frontend and 10
  end-to-end tests pass.

This was checked at 22:32, with Miami at Boston still being played and three games not started. **Still open:** an upset bonus and a
Heat Check with real games (both are covered by tests), and an NBA fan's answers to questions 2 and 3.

### Step 2.20: where a traded player played (2026-12-25): done

The owner saw 2024-25 twice for Luka Doncic and took it for a mistake. The rows are his two teams, but the team column slides out of
view when the table is scrolled. Each team's row now says it under the season, in small letters: "Played for the Lakers", "Played in
Dallas". Cities are used because they stay right for old seasons, when some teams had another name.

### Step 2.21: find a player from Teams (decided 2026-12-25, before building)

The owner wants to search for a player by name on the Teams page, without knowing his team.

- **Two search bars:** "Find a team" stays, and "Find a player" is new. Typing in one empties the other, so it is clear what is shown.
- **Results** take the place of the standings: photo, name, number, position and team. Pressing one opens the player's page, and the
  arrow there leads back to the same search.
- **The same matching as on a team page:** any part of the name, in any order, without accents, so "doncic" finds Dončić.
- **At most 20 results are shown,** with the total and a hint to keep typing.
- **The list of all players** is one answer from our own database, asked for only when somebody starts to search. The search itself runs
  in the browser. ESPN is not involved.

**2.21 (2026-12-25): done.** 535 backend, 314 frontend and 12 end-to-end tests pass. Tried with the 530 real players at 1280 and 320px.

| We learned | Change |
|---|---|
| All three search bars, also the older ones, could lose letters when somebody typed fast: the router updated the page too late | The router updates at once, and an end-to-end test types fast in each search |

## Turn 3: leagues and stats

**Questions to answer:** Is the table fair when people pick a different number of games? Do friends
understand the points without an explanation?

### Step 3.1: friend leagues (2026-12-27)

The owner chose the ranking: by points, with the number of picks and the percentage correct beside them. Someone who picks more games
can lead with a lower percentage, and the table lets everybody see that.

**Rules**

- Anyone can create a league and gets a code of 8 letters and digits to send to friends. Every member sees the code. Capitals, spaces
  and hyphens don't matter when typing it.
- The table counts games that tip off after the league was created. A friend who joins later brings the picks they made since then.
- A game gives the same points in a league as in My picks. A Heat Check that began before the league still counts, because
  otherwise the two pages would disagree.
- Equal points share a place (1, 1, 3). They are listed by percentage, then by name.
- "Picks" means finished games only. Waiting and cancelled games are not in the percentage.
- The Sixth Man has a row in every league, with every game it picked. It never misses a game, so it can lead by quantity.
- Friends' picks appear on a game's page once the game has started, never before. Someone who didn't pick is not listed.
- Only members can see a league. For anyone else it doesn't exist.
- Limits: 50 people in a league, 20 leagues for one person.
- Not included, because the owner hasn't decided: leaving, renaming or deleting a league, and removing a member.

**Evaluation**

- 604 backend tests, 343 frontend tests and 13 end-to-end tests pass. In the new end-to-end test two people share a league at 320px.
- Tried on a temporary copy of the real data, with the first 13 real games, the owner's own picks and two invented friends: one who
  picked the opposite of the owner every time, and one who picked nothing. The leagues' creation dates were moved back in the copy.
  The expected tables were worked out by hand first, and both matched, with upsets, a shared first place and streaks from before the
  league.
- The owner had six correct picks in a row on 26 December, so the Heat Check bonus was seen with real games for the first time.
- A table for 50 people and a whole season takes about a third of a second.

**What we learned**

- With an equal number of picks the table is easy to read. Whether it feels fair when friends skip games is still open: only real
  friends can answer that.
- The Sixth Man led the test table with 98 points from 13 games, against the owner's 88. It picks every game, so somebody who skips
  days will fall behind it even with a better percentage.

### Step 3.2: My stats (2026-12-27)

One page answers three questions: how good are my picks, am I better than the Sixth Man, and which team do I know best?

**Rules**

- Only finished games count. Waiting and cancelled games change nothing.
- **Against the Sixth Man:** only games that both picked. A game it missed is left out for both, so the two percentages are about
  the same games. Its streaks are counted over these games only, so its points here can differ from its points in a league.
- **Streaks:** correct picks in a row, in the order of tip-off, as for the Heat Check. A skipped game does not end one.
- **Best team:** the team with the highest percentage of correct picks when the owner picked it to win, with at least 3 finished picks
  and one of them correct. If equal: more correct picks, then the name.
- The page opens from My picks. A fifth item in the menu would not fit on a small phone.

The planned contract compared all of a user's picks with the bot's. That was changed before building: after a night when the app was
off, the two sides would have had a different number of games.

**Evaluation**

- 635 backend tests, 358 frontend tests and 13 end-to-end tests pass.
- Tried on a temporary copy of the real data. With the owner's 13 finished picks the page showed what was worked out by hand: 8 of 13,
  88 points and a streak of 6, against 9 of 13 and 98 points for the Sixth Man.
- Four older picks without a forecast were then added to the copy. The owner's record changed to 9 of 17, and the comparison stayed at
  the same 13 games, as it should.

**What we learned**

- The first contract had no logo for the best team, so the page had to ask for all 30 teams to show one picture. The logo is now part
  of the answer.
- "Best team" can be a team the owner is mostly wrong about, when it is the only one picked three times. The page shows "Right 1 of 4"
  beside it, so nobody is misled, but it should be looked at again when there are more picks.

### Step 3.3: leaving, renaming and deleting a league (2026-12-27)

The owner decided: members can leave, and the creator can rename or delete the league.

**Rules**

- Anyone can leave. Their row and their names on game pages disappear from the league at once. Their picks and points in My picks stay.
- Someone who left can come back with the code. They bring the same picks as before.
- The creator manages the league. If the creator leaves, the member who has been in it longest manages it, so a league always has
  somebody who can rename or delete it. A creator who comes back is the newest member.
- When the last person leaves, the league is deleted. Nobody could ever see it again.
- Deleting removes the league for everybody and can't be undone. Picks and points stay with their owners.
- Leaving and deleting ask for a confirmation that says what will happen. Renaming doesn't, because it can be changed back.
- The code and the date the table counts from stay the same after a rename.
- Not included, because the owner hasn't decided: removing somebody else from a league, and getting a new code.

**Evaluation**

- 681 backend tests, 371 frontend tests and 13 end-to-end tests pass. The end-to-end test now goes from creating a league to a friend
  taking it over and deleting it.
- Tried with three people on a temporary copy of the real data: the league went from the creator to the second member and then to the
  third, the creator came back as an ordinary member, and after deleting nothing was left behind. No pick changed.

**What we learned**

- Who manages a league can be worked out from who joined first, so the database didn't have to change.
- One new test checked the keyboard focus a moment too early and failed once, when all the checks ran at the same time. It now waits.
  A real browser showed that the page itself was right.

## Turn 4: online for friends (decided 2026-12-24, planned)

The owner wants friends to play from home, so the app gets its own small server, separate from the owner's other projects. An always-on
server also fixes a weak point of running it at home: the bot misses every game that starts while the owner's computer is off.

**Questions to answer:** Does a friend get from the link to a first pick without help? Does the bot pick every day by itself?

**Before it goes online:** one command that starts everything, HTTPS, a limit on login attempts, daily backups that have been restored
once as a test, and a command on the server that sets a new password for a friend who forgot theirs.

### Step 4.1: one command runs everything (decided 2026-12-27, before building)

`docker compose up --build` builds and starts the whole app at <http://127.0.0.1:8210>. This is the same package the server will
run later. Nothing goes online in this step.

- **Two containers.** `web` (Caddy) serves the built pages and passes `/api` to `backend`. Only `web` can be reached from outside,
  and until the app has HTTPS and a login limit, only from this computer. Caddy was chosen because it can get HTTPS certificates
  by itself in the next step.
- **Sample games by default,** so a fresh copy works without ESPN. `SAMPLE_DATA=false` in `.env` gives real games. The two kinds
  never share a database.
- **Nothing private in the package.** Databases, `.env` files and local folders are left out of the images.
- **The data lives outside the containers,** in a Docker volume. Accounts and picks survive a restart and a new version. It is a new,
  empty database: the one in `backend/data/` is not touched or copied.
- **One backend process.** The refresh and the bot run inside it, so a second copy would do the same work twice.
- **Stopping is clean:** within 10 seconds, without being killed in the middle of saving.
- **While the backend is away,** the pages still open and say that the server can't be reached.
- **Development stays as it is:** ports 8200 and 5210, without Docker. The address uses `127.0.0.1` and not `localhost`, because
  browsers share a login cookie between ports, and the two copies would log each other out.

**Checked by** a script, `scripts/smoke-test.sh`, that puts a fresh copy of the code in an empty folder, starts it under another name and
port, plays a pick, restarts, replaces the containers, and deletes only what it made.

**4.1 One command (2026-12-27): done.** 690 backend, 373 frontend and 13 end-to-end tests pass, and all 16 checks of the smoke test. With
real games, on another throwaway copy, the 12 games of the day arrived and the bot made its 12 forecasts by itself. The pages were
looked at in Chromium at 1280 and 320px, with the live logos and photos. Not tried yet: the kind of processor a rented server has (this
computer has another), and a restart in the middle of a real game.

| We learned | Change |
|---|---|
| With ESPN not answering, the app was still running 20 seconds after it was asked to stop | Its threads no longer hold up the end; it stops in about 6 seconds, and a test covers it |
| Waiting for a healthy backend meant no pages at all if it failed to start | The pages open anyway and say that the server can't be reached |
| No code in the contract said "the backend is away" | `backend_unavailable`, sent by the web server |
| A test read messages that two threads had written at the same moment, and failed once | Each message is written in one piece |

### Step 4.2: a + button and a list of leagues (decided 2026-12-27, before building)

The owner looked at the Leagues page and asked for changes. Two large forms took most of the page, and the leagues were a small part.

- **A round + button** in the bottom right corner of the Leagues page. It stays there while scrolling, and opens a window with "Create a
  league" and "Join a league". The two forms leave the page.
- **The page is the list of my leagues:** a picture, the name and the number of people. Pressing any of it opens the league,
  with the table, the invite code and the rest, as before.
- **The picture** is a round badge with the first letters of the league's name, in a colour that belongs to that league. It is drawn by the
  app: nothing is uploaded, so nobody can put an unwanted picture there.
- **At most 20 people in a league,** not 50. The Sixth Man doesn't count. No league has more than 20 today.
- The league's page also says how many of the 20 places are taken and when it was created.

**4.2 The + button and the league list (2026-12-27): done.** 691 backend, 396 frontend and 13 end-to-end tests pass. In the packaged app,
19 friends joined a league, and the next person was told that it is full. The pages were looked at in Chromium at 1280 and
320px, with English, Hebrew and emoji names. Not tried on a real phone, whose keyboard takes part of the screen.

| We learned | Change |
|---|---|
| Starting in the text box would open a phone's keyboard over the two choices | The window starts on the choice |
| Orange already means "me" and the Sixth Man | No badge is orange |
| With very large text, the menu made a small phone scroll sideways | The menu wraps. The league table is still cut off at that size |

**The + moved (2026-12-27).** The owner tried it and wanted the + in the bottom right corner of the green box with the title, not of the
screen. It now scrolls away with the box, and no longer floats over the list or needs a taller footer.

### Step 4.3: where my points came from (decided 2026-12-27, before building)

The owner asked for a detailed list in My picks of how the points were earned. The page showed the total, and small words beside a pick
with a bonus.

- **A summary at the top, "How you got your points":** correct picks, upset bonuses and Heat Checks, each with how many times,
  how much each is worth and what it added, and the total. A kind that hasn't happened yet stays in the list with 0, because it shows
  what else can be earned.
- **Every finished pick shows its own sum,** like a bank statement: "Correct pick +10", "Heat Check +2, 4 in a row", and "Total 24"
  after that game. A wrong pick says 0 and why there is no bonus: the streak starts again.
- **The server works all of it out,** from the same code as the points, so the list can never disagree with the total.
- Waiting picks have no sum yet, and a cancelled game says that it changed nothing.

**4.3 Where my points came from (2026-12-27): done.** 699 backend, 400 frontend and 13 end-to-end tests pass. On a copy of the owner's
real picks, a separate count of the 13 finished games agreed with every part of every pick: 8 × 10, 0 × 5 and 4 × 2, 88 in all. The page was
looked at in Chromium at 1280 and 320px.

| We learned | Change |
|---|---|
| Points, streaks and "best streak" were counted in two places | One walk through the picks gives all of them, and league tables became a little faster |
| A result that arrives late changes the totals after it, because the order is tip-off | Kept: it is the order that decides Heat Checks |
| "Streak starts again" can't be said honestly, because the page doesn't know if there was a streak | A wrong pick only says 0 points and the total |

### Step 4.4: a page with only my points (decided 2026-12-27, before building)

The owner tried the list in My picks and wanted a shorter one: only the games that gave points. Tonight's waiting picks stand above them there.

- **A second button in My picks, "See my points",** beside "See my stats". It opens the My points page, with one arrow back to My picks.
- **Only games that earned points,** newest first: the date, the two teams with the final score, which one I picked, and the points.
- **A bonus has its own line under the game,** with the word "Bonus", the reason and its points: "Bonus: 5 correct picks in a row (Heat Check)
  +2", or "Bonus: the Sixth Man gave Utah only 34% (upset) +5". A game can have both.
- The total is at the top. My picks stays as it is, with every pick.

**4.4 My points (2026-12-27): done.** 705 backend, 410 frontend and 13 end-to-end tests pass. On a copy of the owner's real picks, the page
showed the 8 correct games of 13 finished ones, four with a Heat Check line, and 88 points. No upset has happened in the owner's picks
yet, so that line was looked at with a changed forecast, only in the copy. Looked at in Chromium at 1280 and 320px.

| We learned | Change |
|---|---|
| A game opened from this page led back to its day, not to the list | A game remembers the list it was opened from, also after a visit to a team page |
| "+12 points" with a bonus of "+2" left out where the other 10 came from | A game with a bonus also has the line "Correct pick +10" |

**The summary moved to My points (2026-12-27).** The owner found the board too much on My picks, so it left that page. My points has a shorter
one, "Points summary", without the explanations, and every game there says "Total after this game". On the copy of the real picks the
totals went 10, 20, 30, 40, 52, 64, 76, 88.

### Step 4.5: a league counts every pick (decided 2026-12-27, before building)

The owner wants picks from before the league to count. This replaces a rule of step 3.1.

**Taken back in step 5.8 (2026-12-31):** a league starts at 0 again.

- **The table counts all finished picks** of every member and of the Sixth Man, also from before the league was created or joined. The points
  in a league are then always the same as in My picks.
- **What this costs:** somebody who started playing weeks earlier begins with a lead, and two leagues with the same people have the same
  table. The number of picks and the percentage correct stay beside the points, so that a lead by quantity can be seen.
- Friends' picks on a game's page don't change. They already appear for every game that has started.

**4.5 done (2026-12-27).** 704 backend, 411 frontend and 13 end-to-end tests pass. On a copy of the real data, a league made just now started with
the Sixth Man on 98 points and the owner on 88, from 13 games each: the same as in My picks. A new player begins behind the Sixth Man, and
whether friends mind that is a question for the first real league.

### Step 4.6: a picture for a league (decided 2026-12-27, before building)

The owner asked to add a picture to a league. This replaces a rule of step 4.2, that nothing can be uploaded.

- **Who:** the league's manager adds, changes or removes it, in "Manage this league". Everybody in the league sees it in place of the round
  letters: in the list of leagues and on the league's page. Without a picture the letters stay.
- **What:** a JPEG, PNG or WebP photo from the computer or the phone. The middle square is used, shown in a circle. The manager
  sees how it will look before saving.
- **Privacy:** only members can open the picture. A phone photo can hold the place where it was taken, so the picture is made small in the
  browser before sending, and the server makes a new file from it and keeps nothing else.
- **Safety:** the server decides by reading the picture, not by the file's name, and refuses more than 2 MB or 12 million pixels.
- **Kept in the database,** in a table of its own, so that one backup holds everything. It goes when the league is deleted.
- The app doesn't check what is in a picture. The manager is responsible for it, and it is seen by at most 20 people who know each other.

**4.6 A picture for a league (2026-12-27): done.** 794 backend, 426 frontend and 13 end-to-end tests pass, and the smoke test. In the packaged
app, with 512 MB of memory for the backend, a phone-sized photo with a hidden location was added: the saved picture had none.
The friend saw it in the list and on the page, somebody outside the league got a 404, and ten large pictures at once used less than
300 MB in all. Not tried on a real phone.

| We learned | Change |
|---|---|
| One WebP of 40 million pixels, a file of 345 KB, stopped a backend with 512 MB of memory | The limit is 12 million. It doesn't affect people, because the page makes a photo small before sending |
| A JPEG can hold thousands of scans that keep the server busy for minutes | More than 100 scans are refused |

### Step 4.7: + and pencil on the league's circle (decided 2026-12-27, before building)

The owner wants to add the picture where it is seen, not at the bottom of the page.

- **On the league's page, the circle has a small round button at its bottom right,** for the manager only: a **+** without a picture, and a
  **pencil** with one.
- **+** opens the choice of a photo at once, then a window with the round preview, "Save picture" and "Cancel".
- **The pencil** opens the same kind of window with the picture as it is now, "Change picture" and "Remove picture".
- The "League picture" part leaves "Manage this league". The list of leagues has no such buttons, because there the whole row opens the league.

**4.7 done (2026-12-27).** 429 frontend and 13 end-to-end tests pass. Adding, changing and removing were tried in the packaged app at 1280 and
320px. The button looks 30px wide, but 44px of it can be pressed, so that a thumb finds it. Not tried on a real phone.

**Real games, second check (2026-12-29).** All 12 games of December 27 finished and got their points. The app says 186 points for the owner's 25
finished picks, and a separate count from the database says the same. Every game had a forecast, and none was made after its start.

### Step 4.8: ready to be opened to the internet (decided 2026-12-29, before building)

Until now only one computer can open the app. Online, anybody can try passwords, so this comes before the server.

**A limit on guessing.** After too many wrong tries the app answers "Too many attempts" and says how long to wait.

| What | Counted for | Most |
|---|---|---|
| Wrong password at login | one email address from one internet address | 10 in 15 minutes |
| Wrong password at login | one internet address, all emails together | 50 in 15 minutes |
| Wrong password at login | one email address, from everywhere | 50 in an hour |
| Wrong current password when changing it | one person | 10 in 15 minutes |
| New accounts, tried or made | one internet address | 30 in an hour |
| Wrong league codes | one person | 20 in an hour |

- **Friends often share one internet address** (a home, a class), so the limits for an address are higher than for one email.
- **A stranger could use up somebody's 50 tries,** and then a new login to that account waits for up to an hour. Whoever is logged in stays
  logged in. We accept this, because without that limit many computers together could keep guessing.
- **The answer is the same whether the email has an account or not.** The right password doesn't work during the wait either; otherwise the wait would tell
  a guesser when they are right.
- **Tries sent at the same moment count too,** so that sending a hundred at once doesn't help.
- **The counts are kept in memory** and start again when the backend restarts. No internet addresses are written to the database or the log.
- **Checking a password takes a lot of memory on purpose.** Only a few are checked at once, so that a small server isn't stopped by many logins.

**HTTPS, prepared but not used yet.** A second settings file, `compose.online.yaml`, is for the server only: the site's name in `SITE_ADDRESS`, ports 80 and
443, a certificate that Caddy gets and renews by itself and keeps in a volume, and the login cookie only over HTTPS. Without that
file everything stays as it is, on this computer only.

**4.8 done (2026-12-29).** 829 backend, 433 frontend and 14 end-to-end tests pass, and the smoke test. Then the packaged app was attacked over HTTPS, with
a certificate made on this computer and 512 MB of memory for the backend:

| Tried | Result |
|---|---|
| 30 wrong passwords at the same moment, each with another made-up address | 10 were checked, 20 refused |
| The right password during the wait | Refused, with the time to wait; the logged-in browser stayed logged in |
| An email without an account | The same answers |
| 25 made-up league codes, and 12 wrong current passwords | 20 and 10 were checked |
| 120 logins at once | Memory stayed below 210 MB, and health answered in 0.05 s at most inside the backend |

No address or email was found in the logs.

**Only the real server can show these:** a certificate from Let's Encrypt; that two visitors get two addresses (on a Mac Docker shows one for
all); and how fast it answers many visitors at once. On this Mac, opening 120 connections at the same moment took 10 seconds, also for a page without a login.

### Step 4.9: backups, restoring, and a new password (decided 2026-12-29, before building)

Accounts and picks can't be made again, so nothing goes online before a backup has been restored once.

**Backup**
- **Once a day by itself,** also a short time after the start when the last one is more than a day old. Only for real games; the sample is not worth keeping.
- **Made while the app runs,** as one complete file. It is checked before it counts as a backup, and a failed one never replaces a good one.
- **The last 14 are kept,** in the folder `backups` next to the database. One can also be made by hand at any time.
- **Logins are left out,** so nobody can use a backup to be logged in as somebody else. It still holds emails and scrambled passwords, so only
  the app's own user can read the file, and it never goes into Git or an image.
- **A backup on the same server doesn't help when the server is lost.** `scripts/copy-backup.sh` copies the newest one to the owner's computer.

**Restore**
- **A command, with the app stopped.** It refuses while the app runs, and refuses a file that is damaged or isn't from this app.
- **The database of that moment is kept** beside it, so that a wrong restore can be undone.
- Everybody has to log in again. Picks and accounts from after the backup are lost, and the command says from when the backup is.

**A new password for somebody who forgot theirs**
- **A command for the owner of the server:** it asks for the email address, makes a random password and shows it once. All logins of that person end.
- The person logs in with it and chooses an own password on the Account page. The app sends no email.

**4.9 done (2026-12-29).** 886 backend, 433 frontend and 14 end-to-end tests pass. The smoke test now deletes the containers and the whole volume, and
brings the account and the pick back from a file outside Docker. A copy of the owner's real database was backed up and restored too:
all 16 tables were the same, except for the logins, which are left out on purpose.

| We learned | Change |
|---|---|
| A restore while the app runs would mix the old and the new data | The app and the commands share a lock, and a restore needs it alone |
| Deleted logins can still be read in the unused parts of a database file | The copy is written again completely, so that they are really gone |
| A backup made by hand counts among the 14 | The copy script is for now and then, not for every day |

**4.10 The server is prepared, not created (2026-12-29).** The app was built for a server's processor (amd64) and tried; until now it had only run on
an Apple computer. Sizes and prices are compared in `docs/server.md`. The smallest one is enough, but can't build the app itself, so it gets finished images.
The owner chose a free automatic name from sslip.io, which has the server's address in it. We expected that a certificate might often be refused, because all its
users share one limit; the service says that limit was raised to 250,000, so it is unlikely. The reasons and the second choice are in `docs/server.md`.
The owner's account, picks and league will move to the server, although friends then start behind. The move was rehearsed with a backup of the real data in an empty
copy of the app, and everything arrived unchanged. The steps are in `docs/server.md`.

**4.11 A review agent (2026-12-29).** The two agents that build also wrote the tests of their own work. A third one, `reviewer`, now looks for problems in
finished work and never changes code. The server waits: the public page of the class doesn't ask for one, and the owner checks the rules first.

Its first review was of the whole app. It broke 14 rules on purpose in a copy, and the tests noticed all 14. It also found one real problem:

- **Picks can open again after the answers were shown.** At tip-off everybody sees the bot's pick and the friends' picks. If ESPN then sends a later time for
  the game, or postpones it and gives it a new date, somebody without a pick can still make one, with the answers known. The main agent
  repeated the first case; the second is from the review only. We have not seen ESPN do this to a game that had already closed.
- **Question for the owner before the fix:** does such a game stay closed for good, also when it is played on another day?

| We learned | Change |
|---|---|
| Our tests moved the clock, but never the time of a game after its tip-off | Fixed below; until then rows 2 and 3 of the definition of done were open again |
| ESPN says in `timeValid` whether the time of a game is known, and the import doesn't read it | None yet. The 15 games looked at all had a known time |

**The owner decided: closed for good (2026-12-29).** It is rule 5 in `PLAN.md`. The database now remembers that a game has reached its tip-off, and one place
in the backend decides everything that depends on it. A game postponed before its tip-off still opens again on its new date.

The reviewer then tried to break the fix with 400 random games whose times and states changed up to 8 times. No game with shown answers opened again.
A copy of the owner's real database was upgraded: only the new column was added, and the 260 coming games stayed open.

| We learned | Change |
|---|---|
| A text said that the tip-off had passed, minutes before the new one | The text is now true in both cases |
| If the app was off over the old tip-off, it can't know whether anybody saw the answers | It closes the game. That can be wrong for a game postponed in time, but never unfair |
| About 80 requests in the same instant make half of them fail after 30 seconds. This is older than step 4.11 | Fixed in step 4.12 |

**4.12 Many people at the same moment (2026-12-29).** With 80 requests at once, half failed after 30 seconds. Each request kept its database connection between
its steps, and the threads needed to finish them were all waiting for a connection. More connections only moved the limit, so now three requests use the
database at once and the others wait in line, without holding anything. Slow work, like checking a password, gives its place to others.

| At the same instant | Before | After |
|---|---|---|
| 80 pages | 40 failed, 36 s | all answered, 1.9 s |
| 300 pages and picks, during an import | 40 failed, 260 without an answer after 60 s | all answered, 10.4 s |
| 300 pages, packaged app with 1 processor and 512 MB | not measured | all answered, 1.6 s, 137 MB |

The reviewer hung up in the middle of 1,000 requests, and every place in the line came back. No pick was saved that the backend had refused.

| We learned | Change |
|---|---|
| Three at once are faster than eight, because Python runs one thread at a time | The number is 3, from measuring |
| A busy app told people to check their connection | It now says that it is busy |
| Under hundreds of requests that never stop, a new account can be saved after the person was told that the server didn't answer | Accepted: it needs about 650 open requests. Trying again says that the address already has an account |
| One person with over 1,000 open requests can keep others out | Accepted while the app runs on one computer. Before it goes online: a limit for each address |

**4.13 Seven wishes of the owner (2026-12-29).** After using the app, the owner asked for: a review that also uses the app; "Today" and a calendar on the Vote
page; everything about managing a league behind one button; a clearer text on My picks; and pictures in the README. (The seventh was a question, about how often
statistics are updated: averages and rosters every 6 hours.)

- **A date we know nothing about is not a day without games.** The backend now says which of the two it is, so the page can say "No information for this date".
- **Only the manager changes a league.** The server already refused others; now they don't see the buttons either. When the creator leaves, the
  longest member still becomes manager, because otherwise nobody could ever rename or delete the league.

| We learned from the review that used the app | Change |
|---|---|
| A double-click opened a window and closed it again | A window ignores the second click |
| A tab that stays open past midnight in New York kept the old "today" | It asks again |
| Escape pressed twice while saving hid a failure | The window stays |
| On a phone held sideways the calendar opened without its top | It opens at the top |
| If one month is missing between two others, its days say "no games" | Accepted: only until that month is loaded, a matter of minutes or hours |

Our tests had found none of the first four.

**4.14 A team's games, real ties, and a wrong "Out" (2026-12-29).** The owner saw a player marked "Out" who had been announced as back for that night, and asked
for a team search on the Vote page and for the NBA's own tie-break rules. The lecturer answered that the app must be reachable online, so the limit on open
requests for each address, planned in step 4.12, was built as well.

- **"Out" was only half of what ESPN said.** Its main status stays "Out" after a missed game, while its details say "game-time decision" with a return date. Nine
  players had both that evening. They are now "questionable" when that date is not after their team's next game.
- **Ties follow the rules on nba.com.** They are written for the end of a season, so we had to choose some things ourselves: a percentage is used only when every tied team
  has such a game, and teams that the rules can't separate share a place, where the NBA draws lots.
- **A team's whole regular season** is imported now, not only the coming month. A coming day after the last known game says "no information", because the
  playoffs are not scheduled yet.

| Checked against the real world | Result |
|---|---|
| Places of all 30 teams, next to ESPN's official seeds on the same evening | All the same, with two ties among them |
| The nine players, after the next injury import | The one the owner saw is "questionable" on his team's page. For all nine the return date is the day of the next game |
| One team's schedule | 82 games, 21 October to 11 April |

After seeing it, the owner moved the search to the upper right corner of the Vote page. The matches now open over the page, so typing no longer pushes the games down.
On a phone it stays under the day buttons, where it fits.

**4.15 Trade news (2026-12-30).** On the day of a big trade the owner asked how the app hears of trades. It read every team's roster each 6 hours; now it does so every hour. The
owner then asked for a window called "Trade news" with all about a trade, which only its X closes.

- **ESPN's list of transactions was too slow:** hours after the trade its newest entry was a day old, while the rosters already showed all four players on their new teams. So trades are
  found by comparing rosters, and the list only corrects this: it tells a trade from a signing, and whether draft picks were part of it.
- **No news is better than wrong news.** The first roster we ever read, sample data, and a long time without reading say nothing by themselves. A trade is shown only when the rosters of
  all its teams were read, so never half of one.
- **Closed means closed on every device,** so the server remembers it. A window that a browser closes in another way comes back.

Tried on a copy of the owner's data from before the trade, with ESPN's real rosters: one trade with the right four players, about a minute after the start.

| We learned from the review | Change |
|---|---|
| The X also closed a player who had joined the trade while the window was open, so nobody ever saw him | A trade has a version, and the X closes only what was on the screen |
| A double click on the X pressed what was behind it, on a phone "Log out" or "Leagues" | A window takes the second click with it |
| If ESPN sent old rosters for one reading, a closed trade came back as a new one | The trade is remembered for two days |
| In summer many players are released and signed within a day, which looks like a trade | From July to September ESPN's list must confirm it |
| Two trades with a common team within two hours are shown as one | Accepted |

## Turn 5: reasons to come back (from 2026-12-30)

**Goal:** something new to see every morning, also for somebody who didn't pick.

**5.1 The recap page (2026-12-30).** The owner asked for a page about last night's games: the points of each team in every quarter, unusual events such as injuries, the best
player of each team with his points, rebounds and assists, and the same for earlier days.

Questions before building, answered with 66 finished games of 21 to 29 December from ESPN:

| Question | Answer |
|---|---|
| Are the quarters always there? | Yes, with overtime as a fifth period |
| Who is "the best player"? | ESPN only names leaders for each statistic. We use Game Score, a known formula that also counts missed shots, steals and fouls, so 28 points on 7 of 22 shots don't always win |
| What is unusual? | Overtime (1 of the 66 games), an ejection (2), a flagrant foul (about 1 in 5), and a player who left hurt. We add a comeback from 15 or more behind, and a winning shot in the last 10 seconds |
| How do we know of an injury? | The list of plays has none. ESPN's report of the game and its injury list say that somebody left. We read only the player and the body part from them, and never copy their text. A small injury can be missed, so the page must not say "nobody was hurt" |
| When is it asked? | In the background, once a game is final and again some hours later, because the report comes after the game. Never while a visitor waits |

Tried on a copy of the owner's data with ESPN's real answers: the owner's line for 29 December ("8 of 9 right, +92 points") and every number of that night fit.

| We learned | Change |
|---|---|
| The winning shot of the Pacers on 29 December came with 7.7 seconds left, and our first rule only counted the last 5 | 10 seconds |
| The reviewer calculated all 66 games again on its own | No difference in quarters, best players, comebacks, overtime, ejections and flagrant fouls |
| Made-up sentences could make the page say that a healthy player was hurt, for example "he scored 24 after the center left the game with a sprained ankle" | The rule was turned around: a sentence must fit one narrow pattern, where it first had to avoid a list of exceptions. The 9 real injuries are still found |
| So more injuries are missed: Cooper Flagg's arm on 29 December, told over two sentences | Accepted. A wrong name is worse than a missing one |
| A tab left open overnight stayed on the old day | It asks again every 10 minutes |

**5.2 All-time places, All-Stars, and a calmer bar (2026-12-30).** The owner asked for a title on the page of a player who is in the top ten of all time in three-pointers, points,
rebounds or assists, with his number and a daily update; for All-Star selections among the awards; and for "Log out" to move from the bar to the account page.

| Question | Answer |
|---|---|
| Does ESPN have the all-time lists? | It has one, but it is wrong: LeBron James and Kevin Durant are missing, points from the ABA are mixed in, and there are no three-pointers |
| What do we use? | The first 50 of each list from Wikipedia, read once (accurate as of 27 December 2026), because the totals of retired players never change. Active players in it get their total from ESPN once a day. The number for Stephen Curry's three-pointers was the same in both, and in a third list |
| Can somebody outside the first 50 reach the top ten? | Not within a season. The list should be read again each summer, like the list of champions |
| And All-Star selections? | ESPN has only the MVP of that game. A fixed list by season from Wikipedia, with a new line each February |
| A trap | Gary Payton II, Tim Hardaway Jr. and Larry Nance Jr. have the names of their fathers, who were All-Stars. Players are matched by ESPN's id, never by name |

Tried on a copy of the owner's data with ESPN's real totals: Stephen Curry leads in three-pointers with 4,339 and has 12 All-Star selections; LeBron James is 1st in points, 3rd in assists and 6th in
three-pointers.

| We learned | Change |
|---|---|
| ESPN's answer with totals doesn't say whose they are | A total is believed only if it fits the last one: not lower by more than 25, and not more than a player can add in the days between |
| If ESPN hangs, the page of a player in the lists waited for it although a recent career was saved | It waits 2 seconds at most, then shows the saved one |
| After "Log out" moved to the account page, the next login would have opened that page again | It opens Vote |
| Former All-Stars on no roster now, such as Kevin Love, would come back without their selections | Accepted. To check when the line of February is added |

### After the owner looked at 5.1 and 5.2

| The owner said | Change |
|---|---|
| No separate column for availability; it belongs under the player | On a wide screen the status stands under the name, as on a phone, and the numbers share the freed width |
| The spacing of the recap is uneven | Cards in a row are equally high, quarters stand at the same place in every card, and one set of spaces is used inside them |

**5.3 More on a player's page (2026-12-30).** The owner asked for a way from every team in a player's career to that team's page today, for nicknames ("Turbo" for Deni Avdija), and for every
player who is out: how many games he has missed, and since when. The owner also asked what happens when a player retires.

| Question | Answer |
|---|---|
| Where does a team that moved or changed its name lead to? | To the team it is today: Seattle SuperSonics opens Oklahoma City Thunder, and the link says so |
| Where do nicknames come from? | ESPN has none. A fixed list by ESPN's id from Wikipedia, chosen by hand: only names in real use, no jokes at a player's expense, no plain initials. Most players have none |
| Where do missed games come from? | From what we keep of every finished game since step 5.1: who played. Nothing new is asked of ESPN each day |
| What is a missed game? | A regular-season game of his team after his last one. Games on the bench by the coach's decision directly after it don't count: he was healthy. ESPN marks those, so we keep them too, and read the season's games once more, slowly |
| And a player who has not played this season? | He has missed all games of his team this season |
| What happens now when a player retires? | He disappears within about an hour, with his page. Nobody loses points, and his all-time total stays in the lists. Whether to keep such pages is for the owner to decide |

Tried on a fresh database filled from ESPN, and compared with ESPN's game logs of 14 players who were out.

| We learned | Change |
|---|---|
| ESPN writes "coach's decision" for injured players too. De'Anthony Melton had missed 8 games with his knee, and we said 0 | The bench only delays the beginning. After the first game he misses for another reason, only playing ends it |
| A healthy player outside the squad is not listed at all, like an injured one. If he is hurt today, "out since Nov 27" would be wrong | The page says "Missed 16 games since Nov 27", which is true in both cases |
| "Missed all games this season" was wrong for a player who first sat on the bench | "Missed 5 games, hasn't played this season" |

**5.4 Pages that stay (2026-12-30).** The owner chose to keep the page and the search result of a player who retires or has no team, marked "Retired" or "Not on a team".

| Question | Answer |
|---|---|
| How do we know that he retired? | ESPN says "Free Agent" for Russell Westbrook and Chris Paul, also for players in other leagues (Evan Fournier), and "Inactive" for Dirk Nowitzki and Kobe Bryant. Only "Inactive" is shown as retired |
| Who has such a page? | Everybody who leaves a roster from now on, everybody who played this season and has no team now, and the players of our all-time and All-Star lists whose id we know, when they are on no roster. Not every player in history |
| What is on it? | Everything but a team and an availability: nicknames, all-time places, titles and awards, teams, stats |
| How often is it checked? | When somebody opens the page (with the career, so without another request), and once a week. A player who signs again is on a roster within the hour, and the sign goes away |
| And between two teams, in a trade? | For up to an hour he can be on no roster, and the page says "Not on a team". Before, there was no page |

Tried on a fresh database with ESPN's real answers: DeMar DeRozan (released on 28 December), Russell Westbrook and Chris Paul are "Not on a team", and Kyle Lowry is "Retired".

| We learned | Change |
|---|---|
| A player released during a season got an end year in the future: "Denver Nuggets 2026-2027" in December 2026 | His last team ends in the year in which that season began, as ESPN writes it for players who were traded |

**5.5 Which rating? (2026-12-31).** On the card of Miami at Oklahoma City the owner read "Oklahoma City Thunder have a higher rating", and objected: Miami had the better record, 20-13 against 19-14.

The season was calculated again on a fresh database. The forecast was right: the bot's own rating had Oklahoma City at 1592 and Miami at 1501. Miami had just lost by 33 and by 46, and Oklahoma City had begun the season with a higher rating.

| We learned | Change |
|---|---|
| "Rating" was a word of ours. A reader takes it for the win-loss record | The reasons say "a higher Sixth Man rating". The owner chose the name without numbers |
| A name alone does not say what it is | One line under the reasons: its own score, not the win-loss record; bigger wins and stronger opponents count for more |
| Saved forecasts are never rewritten, so they keep the old words | The line is on every card with reasons, so on theirs too |

**5.6 Online (2026-12-31).** The app runs on its own server with HTTPS, and the owner's account moved there. What was checked and what we learned
is in [server.md](server.md), under "The day it went online".

**5.7 The copy button (2026-12-31).** Soon after the app went online, the owner reported that "Copy code" does not work.

| We learned | Change |
|---|---|
| The button knew one way to copy. A browser can refuse it, and then only the code was selected; or never answer, and then nothing happened at all | An older way is tried first, and the newer one second, with a limit of 1.5 seconds. The button itself says "Copied" |
| Our test replaced the clipboard with a false one, so it could not notice | A browser test presses the button and pastes the code where friends join |

**5.8 A league starts at 0 (2026-12-31).** The owner created the first league on the live site, saw it begin with 364 points for the Sixth Man and 310
for the owner, and changed the decision of step 4.5: everybody starts at 0, the Sixth Man too. That was the open question of 4.5, answered before the first friend joined.

- **What counts:** games that tip off after the league was created, as in step 3.1. When a pick was made and when somebody joined don't matter.
- **One game gives the same points as in My picks.** So a Heat Check that began before the league still counts.
- It holds for leagues that exist already. My picks keeps every point.

**5.9 The picture of a league, large (2026-12-31).** The owner asked for it: pressing the picture on the league's page shows it large, for everybody in the league.
The small + or pencil on it stays for the manager.

- Pictures were kept at 256 pixels, too few to look sharp when large. New ones are kept at up to 640. Older ones stay as they are and look softer until they are uploaded again.
- Making a picture may now need up to 354 MB for a moment in the worst case, before 309. The server has about 440 MB free, and 1 GB of swap.
