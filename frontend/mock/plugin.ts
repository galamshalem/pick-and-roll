import type { IncomingMessage } from 'node:http';
import type { Plugin } from 'vite';
import { createMockApi } from './api.ts';

// Not the backend's name: ports of localhost share cookies, so the mock would end a real login.
const COOKIE = 'pr_mock_session';
const DELAY_MS = 250; // Long enough to see the loading states.
const CAREER_MS = 2500; // The first visit to a player, whose career is fetched then.

/** Answers /api inside the Vite dev server. `apply: 'serve'` keeps it out of builds. */
export function mockApi(): Plugin {
  return {
    name: 'pick-and-roll-mock-api',
    apply: 'serve',
    configureServer(server) {
      const api = createMockApi();
      const visited = new Set<string>();
      server.config.logger.info('\n  Using the MOCK API: data is made up and kept in memory.\n');

      server.middlewares.use('/api', (req, res, next) => {
        readBody(req)
          .then(async (body) => {
            const url = req.url ?? '/';
            const isFirst = url.startsWith('/players/') && !visited.has(url);
            visited.add(url);
            await new Promise((resolve) => setTimeout(resolve, isFirst ? CAREER_MS : DELAY_MS));
            const answer = api.handle({
              method: req.method ?? 'GET',
              url,
              body,
              session: new RegExp(`(?:^|; )${COOKIE}=([^;]+)`).exec(req.headers.cookie ?? '')?.[1],
            });
            res.statusCode = answer.status;
            if (answer.session !== undefined) {
              const value = answer.session ?? '';
              const age = answer.session === null ? '; Max-Age=0' : '';
              res.setHeader(
                'Set-Cookie',
                `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax${age}`,
              );
            }
            if (answer.body === undefined) {
              res.end();
              return;
            }
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify(answer.body));
          })
          .catch(next);
      });
    },
  };
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const file = Buffer.concat(chunks);
  const type = req.headers['content-type'] ?? '';
  if (type.startsWith('image/')) return `data:${type};base64,${file.toString('base64')}`;
  const text = file.toString();
  try {
    return text === '' ? undefined : JSON.parse(text);
  } catch {
    return undefined;
  }
}
