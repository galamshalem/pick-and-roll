# Pick and Roll: frontend

React, strict TypeScript and Vite. Needs Node 22.12 or newer. The API contract is
[`../openapi.yaml`](../openapi.yaml).

```bash
npm ci
npm run dev:mock    # http://localhost:5210 with made-up data, no backend needed
npm run dev         # http://localhost:5210 against the backend on http://localhost:8200
API_PROXY_TARGET=http://localhost:9000 npm run dev   # another backend

npm run lint        # ESLint and Prettier (npm run format fixes the formatting)
npm run typecheck
npm test
npm run build       # production build in dist/
npm run api:types   # regenerate src/api/schema.d.ts after openapi.yaml changes
npm run api:check   # fails if schema.d.ts no longer matches openapi.yaml
```

`/api` is forwarded with its path unchanged (`/api/games` stays `/api/games`). In production, serve
`dist/` and the API from one origin, and answer unknown paths with `index.html`.

## The mock

The mock lives in `mock/` and runs inside the Vite dev server, only with `npm run dev:mock`. The app
itself has no mock code, so there is nothing to switch off in a production build.

- Register for an empty account, or log in as `demo` / `demo-player` for one with 46 picks.
- Data is kept in memory until the dev server restarts.
- **Today** has live, final, postponed and scheduled games, one of them without a forecast. Mavericks at
  Thunder tips off two minutes after the server starts and is final three minutes later.
- **Yesterday** (as `demo`) has a correct pick, an upset, a Heat Check, a wrong pick, a skipped game,
  a missing forecast, a postponed game and a cancelled one. **Two days from now** is empty.

## Where things are

- `src/api/client.ts` makes every request; `errors.ts` has the error types and their texts
- `src/api/schema.d.ts` is generated: don't edit it
- `src/auth/` holds the session and the route guards
- `src/lib/useGameDay.ts` loads a day and refreshes it every 30 seconds while a game is live or due
- `src/test/harness.tsx` runs the whole app against the mock, at a fixed time and time zone

"Today" is always the date the server returns, because a game day is a US Eastern date. Points,
streaks and locks also come from the server and are never worked out here.
