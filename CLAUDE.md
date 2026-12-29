# CLAUDE.md

Pick & Roll: an NBA prediction game. FastAPI + SQLite in `backend/`, React + TypeScript in `frontend/`.
This file is for the main agent. Read `docs/framing.md` (scope), `PLAN.md` (rules, schedule) and `openapi.yaml`
(contract) before starting work.

## How work is split

- Give backend work to the `backend-dev` agent and frontend work to `frontend-dev`, in parallel when neither needs
  the other's result. Each changes only its own folder.
- The main agent owns everything else, and is the only one who edits `openapi.yaml`. After a contract change, tell both
  agents; the frontend regenerates its types with `npm run api:types`.
- When a step is built, the `reviewer` agent looks for problems in it, by reading the code and by using the app in a browser. It never changes code. Repeat each problem yourself, then
  give the fix to the agent that owns that folder, with a test that fails without it.
- Don't trust an agent's report alone: read the changes, run the checks, and try both sides together.

## Each turn of the specification spiral

1. Write the turn's goal and questions in `docs/spiral.md` before building.
2. Build in small tasks. Commit each finished task when it is done, prefixed `backend:`, `frontend:` or `main:`, with a
   message that says what changed. Never back-date commits or invent history.
3. Evaluate with tests and in the browser at desktop size and 320px.
4. Write what was learned in `docs/spiral.md`, and update the specification and the state column in
   `docs/framing.md`.
5. Record tasks, results and fixes in `docs/agent-log.md`.

Anything not in the definition of done needs a decision from the user first.

## Commands

See `README.md`. The backend uses port 8200 and the frontend 5210. All checks listed there must pass before a commit.
