# Pick & Roll

Predict tonight's NBA games, compete with friends, and try to beat the bot. Points only, no money.

**Status:** accounts, tonight's games, picks, scoring and team pages work. The bot picks every
game on game day, if the app is running before tip-off; on the 2025-26 season it got 68.0% right, against 67.0% for always
picking the better record. Friends can share a league with a code and compare points in one table; see [docs/framing.md](docs/framing.md).

## Run it

Needs [uv](https://docs.astral.sh/uv/) and Node 22.12 or newer. In one terminal, with sample games and no internet
connection needed after installing:

```bash
cd backend && uv sync && SAMPLE_DATA=true uv run uvicorn app.main:app --port 8200
```

In a second terminal, then open <http://localhost:5210>:

```bash
cd frontend && npm ci && npm run dev
```

Leave out `SAMPLE_DATA=true` to use real games from ESPN's unofficial feed.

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

## How it was built

Two AI sub-agents (Claude) split the development, with a main agent and a person directing them.

| Document | What it holds |
|---|---|
| [docs/framing.md](docs/framing.md) | The problem, the definition of done and what is out of scope |
| [docs/spiral.md](docs/spiral.md) | Each turn of the specification spiral and what it changed |
| [docs/agent-log.md](docs/agent-log.md) | What each agent was asked, returned and had to fix |
| [PLAN.md](PLAN.md) | Game rules, data source, bot design and schedule |
| [openapi.yaml](openapi.yaml) | The contract between backend and frontend |
| [.claude/agents/](.claude/agents/) | The two agents' instructions |

Not affiliated with the NBA or ESPN. Team logos and player photos belong to their owners; the app links to them at ESPN and this
repository holds no copies.
