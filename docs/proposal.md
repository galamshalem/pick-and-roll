# Project proposal: Pick and Roll

**The problem.** NBA fans predict winners every night, but nobody keeps score, so there is no fair way to know
who really understands the game. Most apps that do keep score are about betting.

**Who it is for.** Friends who follow the NBA and want a quick daily game on their phones, with points and no money.

**The app.** You pick the winners of tonight's games before tip-off. After you lock a pick, you see what the "Sixth
Man" chose, a bot that predicts from team statistics. You can check every player's stats and availability before
deciding, and compete with friends in a league.

**What "done" looks like**

1. A user can register, see tonight's real NBA games and lock a pick that can't be changed after tip-off.
2. Points are given correctly when games end, and automated tests prove it.
3. The bot forecasts every game before it starts, and its accuracy on a full past season is reported next to two
   simple baselines.
4. A team page shows every player's averages and whether they are available, questionable or out.
5. Friends can join a league and see a table that includes the bot.
6. The app runs from a fresh copy with one command.

**Out of scope.** Betting, player predictions, other sports, native mobile apps.

**How it is built.** Two Claude sub-agents split the work: one develops the backend and the other the frontend. They
meet at a shared API contract, and a main agent connects and tests both sides. The project will have at least
three turns of the specification spiral: the core game, the bot with team pages, and leagues.
