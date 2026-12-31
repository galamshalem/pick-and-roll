# Agent log

Each task given to a sub-agent, what it returned, and any fixes sent back.

## Turn 1: core game (2026-12-24)

Both agents were started at the same time from the same commit.

- **backend-dev:** accounts, ESPN import, sample data, games, picks, scoring.
- **frontend-dev:** login and register, Tonight page and pick cards, using mock data from the contract.

**Returned**

- backend-dev: all nine endpoints asked for, 172 tests passing. Reported that ESPN gives rescheduled games a new id, and handled it.
- frontend-dev: all screens asked for, 51 tests passing. Reported that postponed games were unclear in the contract, and
  that the two sides used different ports.

**Main agent's review**

- Re-ran every check, read the main backend modules, and confirmed that the unfamiliar `httpx2` package is genuine.
- Settled the postponed-game rule in the contract.
- Tried both sides together in a browser, and the pages at 320px wide. No problems found.

**Sent back**

- backend-dev: refuse new picks on postponed games; use port 8200 in the README. Fixed, 173 tests passing.

## Turn 2, step 2.1: team pages (2026-12-24)

Both agents were started at the same time from the same commit.

- **backend-dev:** rosters, player averages and injuries from ESPN, the two team endpoints, offline sample.
- **frontend-dev:** team list, team page and links from game cards, using mock data from the contract.

**Returned**

- backend-dev: the imports, both endpoints and the offline sample, 244 tests passing. Compared an injured, a questionable and a
  healthy player with ESPN's own data.
- frontend-dev: all screens asked for, 72 tests passing. Said that the layout had not been seen in a browser.

**Main agent's review**

- Re-ran every check, read the import and refresh code, and ran the refresh against the real feed, which the agent had not done.
- Found two layout problems in the browser that no test had caught.

**Sent back**

- frontend-dev: stat headings broke in half on a computer; on a phone the controls hid the players. Both fixed and
  checked in the browser.

## Turn 2, step 2.2: the bot, measured (2026-12-24)

- **backend-dev, part 1:** past seasons, ratings, choosing the settings on 2023-24 and 2024-25, the report command. Told not to
  fetch or look at 2025-26.
- **frontend-dev:** the bot report page, using mock data from the contract.
- **Main agent:** commit the settings, then run the test once.

**Returned**

- backend-dev: three past seasons, the ratings, the tuning and the test command, 291 tests passing. Reported that it had seen some
  2025-26 results in turn 1, before the rule against it.
- frontend-dev: the bot page, with wording for winning, losing and ties, 99 tests passing. Pointed out that the limit for a "slight"
  gap should be fixed before the test.

**Main agent's review**

- Recalculated the tuning results with separately written code: identical.
- Committed and pushed the settings, then ran the test once and recalculated it: identical.
- Checked the page in the browser with invented winning and losing results, then with the real one.

**Sent back**

- backend-dev: use the error code `not_measured`; document the result.
- frontend-dev: describe only back-to-back games, because the tuning dropped other days of rest.

## Turn 2, step 2.3: the bot, playing (2026-12-24)

- **backend-dev:** forecasts for real upcoming games with reasons, made on game day; forecasts for the sample data.
- **frontend-dev:** what the card says before the bot has picked, and that the bot can't see injuries.

**Returned**

- backend-dev: the season's history, the forecast maker, reasons and sample forecasts, 360 tests passing. Refused to forecast 25
  December from data imported on the 24th, as the rules demand.
- frontend-dev: messages for every case without a forecast, automatic refresh, the injury hint, 115 tests passing. Found that
  rounding could hide an upset bonus.

**Main agent's review**

- Recalculated the five Christmas forecasts with separately written code: identical.
- Read the saving code: the clock is checked again after the database is locked, so nothing is saved after tip-off.
- Checked the reveal in the browser, and that hidden forecasts are not in the API's answer.

**Sent back**

- backend-dev, while it was working: reasons must be short, because long ones filled a phone screen.

## Turn 2, step 2.5: new look (2026-12-24)

- **backend-dev:** `logo_url` for teams and `photo_url` for players.
- **frontend-dev:** parquet floor, neon orange, new app logo, team logos and player photos with fallbacks.

**Returned**

- backend-dev: image links built from data we already had, no database change, 360 tests passing.
- frontend-dev: the new look, 146 tests passing, with a test that measures contrast in the real stylesheet.

**Sent back after the main agent's browser check**

- frontend-dev: the logo didn't read as a P, a stray green strip, a heading out of line. All fixed.

## Turn 2, step 2.6: small game boxes and player search (2026-12-24)

- **frontend-dev:** a clearer "&", a small box per game that opens a game page, and a player search on team pages.

**Returned**

- frontend-dev: all three parts, 193 tests passing. Broke three behaviours on purpose to prove that the tests notice.

**Sent back after the main agent's browser check**

- frontend-dev: the game page's card sat left of a large empty area; now centered.

## Turn 2, step 2.4: from pick to points (2026-12-24)

- **backend-dev:** a command that starts or finishes a sample game and refuses real data.
- **frontend-dev:** an end-to-end browser test against the real backend.

**Returned**

- backend-dev: the `start` and `finish` commands, 392 tests passing.
- frontend-dev: 3 end-to-end tests. Broke the upset bonus, the reveal and the page width on purpose; the tests noticed each.

**Main agent's review**

- Ran everything again, and broke the streak bonus in a copy of the backend: the test failed as it should.

## Turn 2, step 2.7: the owner's notes after playing (2026-12-24)

- **backend-dev:** the total of points in `/me/picks`.
- **frontend-dev:** back arrows, a light orange Sixth Man, links under each team's record, the total in My picks.

**Returned**

- backend-dev: the total over all picks, using the existing scoring, 396 tests passing.
- frontend-dev: the other four notes and the total on the page, 201 tests passing.

**Sent back after the main agent's browser check**

- frontend-dev: "My picks" had disappeared as a visible title; it is back beside the points.

## Turn 2, step 2.8: labels instead of the circle (2026-12-24)

- **frontend-dev:** "Your pick" and "Sixth Man" labels beside the team instead of the hand-drawn circle.

**Returned**

- frontend-dev: one label component for both pages, 209 tests passing. Nothing was sent back.

## Turn 2, step 2.9: log in with an email address (2026-12-24)

- **backend-dev:** email addresses for accounts, login by email, old databases upgraded at start.
- **frontend-dev:** the login and registration forms, the mock and the tests.

**Returned**

- backend-dev: email login, a safe upgrade of older databases, and addresses kept out of logs and other answers; 434 tests passing.
- frontend-dev: both forms, the mock and the tests; 222 tests passing.

**Changed by the main agent**

- The email field on registration is now marked as the login name for password managers. The main agent had asked for the wrong value.

## Turn 2, step 2.10: account page (2026-12-24)

- **backend-dev:** changing the password, and the day the account was made.
- **frontend-dev:** the account page, its link in the header, and the password form.

**Returned**

- backend-dev: the password change and the join date, 449 tests passing. It also closed a timing gap in login that wasn't in the task.
- frontend-dev: the account page and its header link, 234 tests passing. Nothing was sent back.

## Turn 2, step 2.11: sample sign and closed games (2026-12-24)

- **backend-dev:** say whether the database holds sample games, and whether each game is open for picks.
- **frontend-dev:** the "Sample games" sign, and a closed state instead of a form that can't work.

**Returned**

- backend-dev: both facts, tested against the answer to a real pick; 461 tests passing.
- frontend-dev: the sign and the closed state, 260 tests passing. Nothing was sent back.

## Turn 2, step 2.12: one arrow on the game page (2026-12-24)

- **main agent:** made this change itself, because it was a few lines. No agent was used.

## Turn 2, step 2.13: East and West (2026-12-24)

- **backend-dev:** each team's conference, record and place.
- **frontend-dev:** the Teams page in two columns.

Both were new agents, because the earlier ones could not be continued. They started from their role files, the contract and this spec.

**Returned**

- backend-dev: conferences and places from the same records as the team pages, 466 tests passing.
- frontend-dev: the two columns, 265 tests passing. It added a refresh every five minutes and a notice when a refresh fails. Nothing was
  sent back.

## Turn 2, step 2.14: one arrow on team pages too (2026-12-24)

- **main agent:** made this change itself, because it was a few lines. No agent was used.

## Turn 2, step 2.15: injuries just before a game (2026-12-24)

- **main agent:** made this change itself, because it was a few lines in one module. No agent was used.

## Turn 2, step 2.16: playoffs, play-in, out (2026-12-24)

- **frontend-dev:** the dividers in both columns.

**Returned**

- frontend-dev: the dividers and a shorter note under the table, 269 tests passing. Nothing was sent back.

## Turn 2, step 2.17: player pages (2026-12-24)

- **main agent:** tried the source on 15 players (titles on 12), found that titles are missing, and wrote the rule and the contract.
- **backend-dev:** `GET /players/{player_id}`.
- **frontend-dev:** the player page and the links to it.

**Returned**

- backend-dev: the endpoint with limits on how many visitors can wait for ESPN; 523 tests, then 530.
- frontend-dev: the page and the links; 290 tests.
- **Sent back once, by the main agent:** college awards looked like NBA awards. The contract got a `college` field, and both agents
  added it.

## Turn 2, step 2.18: from a team back to all teams (2026-12-24)

- **main agent:** made this small change itself. No agent was used.

## Turn 2, step 2.19: "Tonight" is now "Vote" (2026-12-24)

- **main agent:** made this small change itself. No agent was used.

## Turn 2: the first real game day (2026-12-25)

- **main agent:** compared the bot's picks, the first result and the owner's points with ESPN and PLAN.md, and ran all the tests. No
  agent was used, and nothing had to be fixed.

## Turn 2, step 2.20: where a traded player played (2026-12-25)

- **main agent:** made this small change itself. No agent was used.

## Turn 2, step 2.21: find a player from Teams (2026-12-25)

- **main agent:** the rules and the contract for `GET /players`; tried both parts together.
- **backend-dev:** the list of all players.
- **frontend-dev:** the second search bar, the results and the way back to them.

**Returned**

- backend-dev: the endpoint, one query, about 6 ms for 530 players; 535 tests.
- frontend-dev: the search; 314 tests.
- **Fixed by the main agent:** fast typing lost letters in every search bar, a fault older than this step. No test had typed fast.

## Turn 3, step 3.1: friend leagues (2026-12-27)

- **main agent:** the rules and the contract, committed before the work began; tried both parts together with real games.
- **backend-dev:** leagues, codes, the table and friends' picks.
- **frontend-dev:** the league pages, friends' picks on a game's page and the end-to-end test.

Both worked at the same time from the contract.

**Returned**

- backend-dev: five routes and two tables, with limits that also hold when requests arrive together; 604 tests.
- frontend-dev: the pages; 343 tests, 13 end-to-end tests.
- Nothing was sent back.

## Turn 3, step 3.2: My stats (2026-12-27)

- **main agent:** the rules and a fairer contract for the comparison, before the work began; tried it with the owner's real picks.
- **backend-dev:** `GET /me/stats`.
- **frontend-dev:** the My stats page and the way to it from My picks.

**Returned**

- backend-dev: the endpoint, with the record function now shared with leagues; 635 tests.
- frontend-dev: the page, and a gap in the contract: the best team had no logo.
- **Fixed by the main agent:** `logo_url` added to the contract, the backend and the page.

## Turn 3, step 3.3: leaving, renaming and deleting a league (2026-12-27)

- **main agent:** the rules, above all who manages a league when its creator leaves, and the contract; tried it with three people.
- **backend-dev:** the three routes and who manages a league.
- **frontend-dev:** the "Manage this league" part and the confirmations.

**Returned**

- backend-dev: the routes, safe when two people act at the same moment; 681 tests. It also fixed a possible server error in the table
  when a league was deleted at that very moment.
- frontend-dev: the screens; 371 tests.
- **Fixed by the main agent:** two tests that sometimes checked the keyboard focus too early.

## Turn 4, step 4.1: one command runs everything (2026-12-27)

- **main agent:** the rules, `compose.yaml`, the smoke test, and the run with real games.
- **backend-dev:** the backend's container and a folder for the databases.
- **frontend-dev:** the web container, with Caddy.

**Returned**

- backend-dev: the container, and a fix for something it found on the way: the app didn't stop while ESPN was slow; 690 tests.
- frontend-dev: the container and its security rules; 373 tests. It named a gap in the contract, and pointed out that the pages should
  not wait for the backend. It also fixed a late keyboard focus from step 3.3.
- **Fixed by the main agent:** the new code in the contract, the order of starting, and a new test that failed once in the full run.

## Turn 4, step 4.2: the + button and the league list (2026-12-27)

- **main agent:** the rules after the owner's request, the contract, and a try with 21 people in the packaged app.
- **backend-dev:** 20 people per league.
- **frontend-dev:** the + button and its window, the list with badges, and the league's header.

**Returned**

- backend-dev: the limit, also tested on a league that already has more people; 691 tests.
- frontend-dev: the screens, with one shared part for both kinds of window; 396 tests.
- Nothing was sent back.
- **Changed by the main agent afterwards:** the + moved into the green box, after the owner tried it.

## Turn 4, step 4.3: where my points came from (2026-12-27)

- **main agent:** the rules after the owner's request, the contract, and a separate count of the owner's real picks.
- **backend-dev:** the streak and running total of each pick, and the three sources.
- **frontend-dev:** the board and the sum of each pick in My picks.

**Returned**

- backend-dev: the numbers, all from the one place that already gives the points; 699 tests.
- frontend-dev: the page; 400 tests. It still opens with a backend that doesn't have the new numbers.
- Nothing was sent back.

## Turn 4, step 4.4: My points (2026-12-27)

- **main agent:** the rules after the owner's request, the contract, and a try with a copy of the owner's real picks.
- **backend-dev:** a filter for picks that earned points.
- **frontend-dev:** the button, the page and the bonus lines.

**Returned**

- backend-dev: the filter, applied after scoring, so streaks stay right; 705 tests.
- frontend-dev: the page; 410 tests. My picks and My points share their loading, pages and team lines.
- Nothing was sent back.
- **Changed by the main agent afterwards:** the points summary moved from My picks to My points, and each game there has the total after it.

## Turn 4, step 4.5: a league counts every pick (2026-12-27)

- **main agent:** the changed rule after the owner's request, with the small changes in the contract, the backend, the page and their tests.

## Turn 4, step 4.6: a picture for a league (2026-12-27)

- **main agent:** the rules after the owner's request, the contract, and a try in the packaged app with little memory.
- **backend-dev:** reading, cleaning, saving and serving the picture.
- **frontend-dev:** adding, changing and removing it, with a preview.

**Returned**

- backend-dev: the routes; 84 new tests. It tried its own limit and found that one allowed file could stop a small server.
- frontend-dev: the screens; 15 new tests. The security rules of the pages didn't have to be loosened.
- **Fixed by the main agent:** the limit, from 40 to 12 million pixels, in the contract, the code and the tests.

## Turn 4, step 4.7: + and pencil on the league's circle (2026-12-27)

- **main agent:** the changed design after the owner's request, and a try in the packaged app.
- **frontend-dev:** the button on the circle and the window for the picture; 429 tests. Nothing was sent back.

## Turn 4, step 4.8: limits on guessing, and HTTPS (2026-12-29)

- **main agent:** the rules and the contract; a check of the owner's points against the database; attacks on the packaged app.
- **backend-dev:** the limits, a short line for checking passwords, and the visitor's address behind the web server.
- **frontend-dev:** tests for the four forms, the web server's HTTPS settings, and `compose.online.yaml`.

**Returned**

- backend-dev: many logins at once could have used more memory than a small server has, so only two passwords are checked at once.
- frontend-dev: HTTPS tried without a real certificate. It left IPv6 off, because Docker can hide the visitor's address there.
- **Fixed by the main agent:** nothing in the code. Its own attack script was wrong twice before it measured anything.

## Turn 4, step 4.9: backups, restoring, and a new password (2026-12-29)

- **main agent:** the rules, `scripts/copy-backup.sh`, losing everything in the smoke test, and a try with a copy of the real data.
- **backend-dev:** the daily backup, the restore, and the command for a new password; 57 new tests, one of which breaks off a restore at every step.
- **frontend-dev:** nothing to do in this step.

## Turn 4, step 4.11: a review agent (2026-12-29)

- **reviewer (new):** the whole app at `daa0839`, against the definition of done, the rules and the contract.

**Returned**

- One problem with proof: picks can open again after tip-off when the time of a game moves. Two suspicions: games without a known time, and
  no warning on a player's page when the injury report is old.
- Checked and right: scoring against a separate calculation, 20 picks at once, league privacy and the limit of 20, backups and restoring.
- It said itself that its browser check had loaded logos from ESPN, although its role says no outside sites. Next time those are blocked.

**Main agent:** repeated the first way to the problem in a separate copy (a pick after tip-off got 201 in place of 409). Not fixed yet.

**The fix, after the owner's decision**

- **backend-dev:** remembers in the database that a game was closed, with 22 new tests. It also found that a makeup of a game still marked live became a
  separate, open game, and closed that too.
- **frontend-dev:** texts for games that are closed for good, and friends' picks from the moment of tip-off.
- **reviewer, second time:** the fix holds. Found a wrong text and an old rule in a README, both sent back and corrected, and an overload problem that
  its first review had missed.
- **main agent:** read the backend changes, ran every check, upgraded a copy of the real data, and repeated the overload (80 at once: 40 failed).

## Turn 4, step 4.12: many people at the same moment (2026-12-29)

- **backend-dev:** proved the cause first, then the waiting line, with 13 new tests that don't depend on timing.
- **frontend-dev:** the message for a busy app.
- **reviewer:** the fix holds. It found the wrong message, and two limits under much heavier load that are written down in `docs/spiral.md`.
- **main agent:** repeated the problem, read the change, and tried the packaged app with the limits of a small server.

## Turn 4, step 4.13: seven wishes of the owner (2026-12-29)

- **backend-dev:** `has_schedule` for a day; confirmed that tests already cover who may change a league.
- **frontend-dev:** Today, the calendar, the managing window and the new text; then four fixes from the review.
- **reviewer, now with two halves:** read the code and used the app as a creator, a member, an outsider, on a phone, with the keyboard, and at night in Israel. All
  wishes work; five small problems, four of them fixed.
- **main agent:** the reviewer's new role, the contract, all checks, and the README pictures with made-up players.

## Turn 4, step 4.14: a team's games, ties, and a wrong "Out" (2026-12-29)

- **main agent:** found the reason for the wrong "Out" in ESPN's answer, read the NBA's rules, and wrote the contract. Compared all 30 places with ESPN's seeds.
- **backend-dev:** the injury rule, the tie-breaks in a module of their own, a team's games with the later months, and 100 open requests for each address.
- **frontend-dev:** the search on the Vote page and the page of a team's games.
- **reviewer:** wrote its own version of the tie-breaks and compared 14,417 random seasons: no differences. Tried to get around the limit and the hidden bot pick
  without success. Found three small problems in the search: "la" didn't show the Lakers, and two about the keyboard. All fixed by frontend-dev.

## Turn 4, step 4.15: Trade news (2026-12-30)

- **main agent:** compared ESPN's two sources on a real trade, wrote the contract, and kept a copy of the data from before the trade to test with.
- **backend-dev:** rosters every hour, and finding trades in them, with the real trade as a test. It broke 7 rules on purpose; its tests missed 3, so it added 5 more.
- **frontend-dev:** the window. It waits while somebody types or has another window open.
- **reviewer:** 84 made-up leagues with failing and late rosters: no trade that wasn't one. Four problems in how news is closed and comes back, all fixed by both agents.

## Turn 5, step 5.1: the recap page (2026-12-30)

- **main agent:** looked at 66 finished games to learn what ESPN knows, wrote the contract, and tried both sides together on a copy of the real data.
- **backend-dev:** reads each finished game in the background, works out the best players and events, and finds injuries in two texts of ESPN without keeping them.
- **frontend-dev:** the page, with the day buttons shared with Vote, and a fifth item in the menu that still fits on a small phone.
- **reviewer:** its own calculation of all 66 games gave the same numbers. It broke the injury rules with made-up sentences, and found a tab that stayed on the old day. Both agents
  fixed their part, each with tests that failed before.

## Turn 5, step 5.2: all-time places, All-Stars and the bar (2026-12-30)

- **main agent:** found that ESPN's all-time list is wrong, compared three sources, made the fixed lists, and took out three sons who had been given the records of their fathers.
- **backend-dev:** the places with a daily reading at 12:00 UTC, the rules for believing a total, and All-Star selections among the awards. It broke 35 rules on purpose; its tests missed one, so it added one.
- **frontend-dev:** the titles under the name, the bar without "Log out", and logging out from the account page.
- **reviewer:** compared the lists with the source and with real rosters, swapped the totals of players, and used 11 pages at 11 sizes. One small problem, fixed.

After the owner's look: **frontend-dev** moved the availability under the player and evened out the recap, with browser tests that measure the gaps. **main agent** ran those tests against the old design (6 failed, as they should) and evened out the list "Other games", which was still uneven on a phone.

## Turn 5, step 5.3: teams, nicknames and missed games (2026-12-30)

- **main agent:** the contract, a list of 82 nicknames chosen by hand from Wikipedia, and the comparison of missed games with ESPN's game logs. It found that ESPN calls injured players "coach's decision" too, and fixed a game counted on the evening of a trade. In the end 14 of 14 players agreed.
- **backend-dev:** missed games from what the app already keeps, former team names, and reading old games again for the bench. It was not allowed to read the owner's database, so the trial used a fresh one.
- **frontend-dev:** every team as a link with one way back, nicknames, and the line about missed games. It noticed that "all games" could be untrue.
- **reviewer:** 3,000 made-up seasons with its own calculation, no difference; and found that "out since" could be untrue for a healthy player outside the squad.

## Turn 5, step 5.4: pages that stay (2026-12-30)

- **main agent:** compared ESPN's word for 22 players (abroad, released, retired) before trusting "Inactive" as retired; the contract; and the end year the reviewer asked for.
- **backend-dev:** a table of players without a team, filled when a roster loses somebody and once an hour for those already gone, and a weekly look at ESPN's word.
- **frontend-dev:** one sign for both cases, on the page and in the search.
- **reviewer:** 1,500 made-up roster readings with and without the new code (the trades stayed the same), and the end year in the future.

## Turn 5, step 5.5: which rating? (2026-12-31)

- **main agent:** calculated both teams' ratings again from ESPN's results, to see whether the bot or only its words were wrong (only the words), ran all checks and retook the README picture of the game page.
- **backend-dev:** the new words in the reasons and in the sample forecasts.
- **frontend-dev:** the explanation on the card and on the bot's page, also for forecasts with the old words.

## Turn 5, step 5.6: online (2026-12-31)

- **owner:** created the server in Azure.
- **main agent:** installed the app, checked it on the real server, and moved the owner's account from a backup.

## Turn 5, step 5.7: the copy button (2026-12-31)

- **main agent:** pressed the button in real browsers with the clipboard refused, missing and silent, and found the two cases that fail.
- **frontend-dev:** the second way to copy, the word on the button, 18 unit tests and a browser test that really pastes.

## Turn 5, step 5.8: a league starts at 0 (2026-12-31)

- **main agent:** the rule in the contract, the checks and the update of the live site.
- **backend-dev:** all picks are scored first and only then the earlier games left out. It broke the rule in four ways, and the tests noticed each.
- **frontend-dev:** the text on the page, and a browser test that starts at 0 and then finishes a game.

## Turn 5, step 5.9: the picture of a league, large (2026-12-31)

- **main agent:** noticed that the saved pictures were too small for it, compared the memory with what the server has, ran the checks and updated the site.
- **backend-dev:** larger pictures, and the memory they need, for seven kinds of files.
- **frontend-dev:** the window, tested at three screen sizes with the longest name.
