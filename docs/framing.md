# Framing document

## The problem

NBA fans argue about who will win every night, but nobody keeps score. Predictions disappear in group
chats, people remember only the ones they got right, and there is no fair way to tell whether someone
really knows basketball or just follows the favourites. Most prediction apps are built around betting.

## Who it is for

Friends who follow the NBA regularly and want a quick daily game, mostly on their phones, without money.

## The solution in one sentence

Pick tonight's winners before tip-off, get points, and see whether you beat your friends and a bot that
picks by statistics.

## Definition of done

The project is done when every line can be shown to be true:

| # | Statement | How it is checked | State |
|---|---|---|---|
| 1 | A new user can register, see the day's games and lock a pick | End-to-end test | Done |
| 2 | A pick can't be changed, or made after tip-off, even by calling the API directly | API test | Done. The review found a way around it when a game's time moved after tip-off; closed in step 4.11 |
| 3 | The bot's pick is hidden until the user has picked or the game has started | API test | Done, with the same fix as in row 2 |
| 4 | When a game ends, points follow the rules in PLAN.md, including upsets and streaks | API test | Done |
| 5 | The bot has a forecast, made before tip-off, for every scheduled game with two known teams | API test | Built and tested; seen on the first real game day, 25 December |
| 6 | The bot's accuracy on the 2025-26 season is reported next to two simple baselines, whatever the result | Report command | Done: 68.0%, against 67.0% and 55.4% |
| 7 | A team page shows every player's averages and availability, and never shows "available" without an injury report | API and component tests | Done |
| 8 | Friends can join a league by code and see a table that includes the bot | End-to-end test | Done |
| 9 | Every page works at 320px wide without sideways scrolling | Browser check and end-to-end test | Done for the pages built so far |
| 10 | The app runs from a fresh copy with one documented command, using sample data and no internet | Clean-copy run | Done: `docker compose up --build`, checked by `scripts/smoke-test.sh` |
| 11 | Friends can play from their own homes at an HTTPS address, and accounts, picks and points survive a restart of the server | Check on the live site, from a phone on another network | Online since 2026-12-31, and it survived a restart. The check from a phone is open. The lecturer confirmed on 29 December that he needs the app online to check it |

The bot does not have to beat the baselines. Measuring it honestly is the requirement.

## Out of scope

- Money, betting or odds
- Player predictions, fantasy teams, other sports
- Injuries as an input to the bot (there are no past injury reports to test it on)
- Native mobile apps, push notifications, chat
- Password reset, confirming an email address, and sending any email
- Running it as a public service for many users. It goes online for a group of friends and for the course

## Main risks

| Risk | What we do |
|---|---|
| ESPN's feed is unofficial and may change or stop | One module uses it, data is saved, sample data works offline |
| Online, somebody can try passwords again and again | Login attempts are limited before the app goes online |
| Two agents build parts that don't fit | A shared API contract, checked by tests on both sides |
| The bot looks good because it saw the answers | Only information from before each game; one test on an unused season |
