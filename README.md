# Pick & Roll

Predict tonight's NBA games, compete with friends, and try to beat the bot. Points only, no money.

**Status:** accounts, tonight's games, picks, scoring and team pages work. The bot picks every
game on game day, if the app is running before tip-off; on the 2025-26 season it got 68.0% right, against 67.0% for always
picking the better record. Friends can share a league with a code and compare points in one table; see [docs/framing.md](docs/framing.md).

## Pictures

![The Vote page: today's games as small boxes, and which of them are not picked yet](docs/pictures/vote.png)

| | |
|---|---|
| **One game:** my pick, and what the Sixth Man thinks after it | **A league:** friends and the Sixth Man in one table |
| ![A game page with my pick and the bot's 72% for the Lakers](docs/pictures/game.png) | ![A league table with five people and the bot](docs/pictures/league.png) |
| **Calendar:** the games of any date | **My points:** which games they came from |
| ![The calendar window on the Vote page](docs/pictures/calendar.png) | ![The page with my points for each game](docs/pictures/points.png) |

**Recap:** how last night's games went, with the points of each quarter, the best players and unusual events. Earlier days are one press away.

![The Recap page with the points of each quarter and the best players](docs/pictures/recap.png)

**A player:** places in the all-time top ten, titles and awards, and every season.

![The page of LeBron James with his three all-time places](docs/pictures/player.png)

On a phone:

<img src="docs/pictures/phone.png" alt="The Vote page on a phone" width="280">

The people who play in the pictures are made up, and the games are the sample games.

## Run it

Needs [Docker](https://docs.docker.com/get-docker/). One command builds and starts everything, with sample games:

```bash
docker compose up --build
```

Then open <http://127.0.0.1:8210> and register with any email address; nothing is sent to it. Building downloads packages; after
that the app needs no internet, except for the logos and photos, which come from ESPN.

- **Stop:** `Ctrl+C`. Accounts and picks are kept, also after `docker compose down`. Adding `-v` to that command deletes them.
- **Real games** from ESPN's unofficial feed: `cp .env.example .env`, set `SAMPLE_DATA=false` in it, and start again.
- **Backups:** with real games the app makes one every day and keeps 14. `scripts/copy-backup.sh` copies a new one to your computer. How to
  restore one, and how to give somebody a new password, is in [backend/README.md](backend/README.md#backups).
- Only the computer it runs on can open it. How our server was made is in [docs/server.md](docs/server.md), and `compose.online.yaml` has the settings for a server on the internet, with HTTPS;
  how to use it is written at its top.

## Develop it

Needs [uv](https://docs.astral.sh/uv/) and Node 22.12 or newer. In one terminal, with sample games:

```bash
cd backend && uv sync && SAMPLE_DATA=true uv run uvicorn app.main:app --port 8200
```

In a second terminal, then open <http://localhost:5210>:

```bash
cd frontend && npm ci && npm run dev
```

Leave out `SAMPLE_DATA=true` to use real games.

## Test it

```bash
cd backend && uv run pytest && uv run ruff check . && uv run ruff format --check .
cd frontend && npm run lint && npm run typecheck && npm run api:check && npm test && npm run build
```

The end-to-end test plays a whole round in a real browser, from registering to the points. It starts its own servers with a
temporary database. The browser has to be installed once.

```bash
cd frontend && npx playwright install chromium && npm run test:e2e
```

This one tries the containers the way a new person would: a fresh copy, a pick, a restart and new containers, on throwaway data.

```bash
scripts/smoke-test.sh
```

## How it was built

Two AI sub-agents (Claude) split the development, one for the backend and one for the frontend. A third one reviews: it reads the code and
uses the app in a browser, but never changes anything. A main agent and a person direct them.

| Document | What it holds |
|---|---|
| [docs/framing.md](docs/framing.md) | The problem, the definition of done and what is out of scope |
| [docs/spiral.md](docs/spiral.md) | Each turn of the specification spiral and what it changed |
| [docs/agent-log.md](docs/agent-log.md) | What each agent was asked, returned and had to fix |
| [PLAN.md](PLAN.md) | Game rules, data source, bot design and schedule |
| [openapi.yaml](openapi.yaml) | The contract between backend and frontend |
| [.claude/agents/](.claude/agents/) | The three agents' instructions |

Not affiliated with the NBA or ESPN. Team logos and player photos belong to their owners; the app links to them at ESPN and this
repository holds no copies, apart from the small logos that can be seen in the pictures above.
