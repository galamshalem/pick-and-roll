// The only module that makes requests. Same origin, so the browser sends the session cookie.
import { errorFromBody, NetworkError, ServerError, SessionExpiredError } from './errors';
import type {
  BotReport,
  Credentials,
  Game,
  GameDay,
  Health,
  League,
  LeaguePick,
  PasswordChange,
  PicksPage,
  PlayerPage,
  PlayerSummary,
  Recap,
  Registration,
  Side,
  Standings,
  Stats,
  TeamPage,
  TeamSchedule,
  TeamStanding,
  TeamSummary,
  Trade,
  TradeNews,
  User,
} from './types';

let onSessionExpired: () => void = () => {};

/** Called when a request that needs a session gets a 401. */
export function setSessionExpiredHandler(handler: () => void): () => void {
  onSessionExpired = handler;
  return () => {
    onSessionExpired = () => {};
  };
}

interface Options {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Sent as JSON, or as it is when it is a file. */
  body?: unknown;
  signal?: AbortSignal;
  /** Needs no session: a 401 means wrong details, not an ended session. */
  isPublic?: boolean;
  /** In the background: it doesn't count as sending, and an ended session is left to the page's requests. */
  isQuiet?: boolean;
}

let sending = 0;

/** Whether a change is on its way to the server. */
export function isSending(): boolean {
  return sending > 0;
}

async function request<T>(path: string, options: Options = {}): Promise<T> {
  const counts = (options.method ?? 'GET') !== 'GET' && !options.isQuiet;
  if (counts) sending += 1;
  try {
    return await ask<T>(path, options);
  } finally {
    if (counts) sending -= 1;
  }
}

async function ask<T>(path: string, options: Options): Promise<T> {
  const { method = 'GET', body, signal, isPublic = false, isQuiet = false } = options;

  const isFile = body instanceof Blob;

  let response: Response;
  let text: string;
  try {
    response = await fetch(`/api${path}`, {
      method,
      signal,
      // A window that is closed right before the tab is still closed.
      keepalive: isQuiet && method !== 'GET',
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        ...(body === undefined ? {} : { 'Content-Type': isFile ? body.type : 'application/json' }),
      },
      body: body === undefined || isFile ? body : JSON.stringify(body),
    });
    text = await response.text();
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new NetworkError();
  }

  if (response.status === 401 && !isPublic) {
    if (!isQuiet) onSessionExpired();
    throw new SessionExpiredError();
  }
  if (response.status === 204) return undefined as T;

  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new ServerError(response.status);
  }
  if (!response.ok) throw errorFromBody(response.status, data);
  return data as T;
}

export function getHealth(signal?: AbortSignal): Promise<Health> {
  return request('/health', { signal, isPublic: true });
}

export function register(registration: Registration): Promise<User> {
  return request('/auth/register', { method: 'POST', body: registration, isPublic: true });
}

export function login(credentials: Credentials): Promise<User> {
  return request('/auth/login', { method: 'POST', body: credentials, isPublic: true });
}

export function logout(): Promise<void> {
  return request('/auth/logout', { method: 'POST' });
}

export function getMe(signal?: AbortSignal): Promise<User> {
  return request('/auth/me', { signal });
}

/** Ends the user's other sessions, not this one. */
export function changePassword(change: PasswordChange): Promise<void> {
  return request('/auth/password', { method: 'POST', body: change });
}

/** Without a date the server answers with today's games, by its own US Eastern clock. */
export function listGames(date: string | null, signal?: AbortSignal): Promise<GameDay> {
  const query = date === null ? '' : `?${new URLSearchParams({ date })}`;
  return request(`/games${query}`, { signal });
}

export function getGame(gameId: string, signal?: AbortSignal): Promise<Game> {
  return request(`/games/${encodeURIComponent(gameId)}`, { signal });
}

export function lockPick(gameId: string, side: Side): Promise<Game> {
  return request(`/games/${encodeURIComponent(gameId)}/pick`, { method: 'POST', body: { side } });
}

/** A backend from before the standings answers without conference, rank and record. */
export function listTeams(signal?: AbortSignal): Promise<TeamStanding[] | TeamSummary[]> {
  return request('/teams', { signal });
}

export function getTeam(teamId: string, signal?: AbortSignal): Promise<TeamPage> {
  return request(`/teams/${encodeURIComponent(teamId)}`, { signal });
}

/** How the games of a day went. Null is the newest day with a finished game. */
export function getRecap(date: string | null, signal?: AbortSignal): Promise<Recap> {
  return request(date === null ? '/recap' : `/recap?date=${encodeURIComponent(date)}`, { signal });
}

/** Every game of the newest season, by tip-off. */
export function listTeamGames(teamId: string, signal?: AbortSignal): Promise<TeamSchedule> {
  return request(`/teams/${encodeURIComponent(teamId)}/games`, { signal });
}

/** Trades I haven't closed yet, newest first. */
export function getTradeNews(signal?: AbortSignal): Promise<TradeNews> {
  return request('/trades/news', { signal, isQuiet: true });
}

/** They come back only when another player joins them, on any device. */
export function closeTradeNews(shown: Trade[]): Promise<void> {
  const body = { trades: shown.map(({ id, version }) => ({ id, version })) };
  return request('/trades/news/close', { method: 'POST', body, isQuiet: true });
}

/** Everybody with a page, by name: also players who retired or have no team. */
export function listPlayers(signal?: AbortSignal): Promise<PlayerSummary[]> {
  return request('/players', { signal });
}

/** The first visit to a player can take several seconds. */
export function getPlayer(playerId: string, signal?: AbortSignal): Promise<PlayerPage> {
  return request(`/players/${encodeURIComponent(playerId)}`, { signal });
}

export function getBotReport(signal?: AbortSignal): Promise<BotReport> {
  return request('/bot/report', { signal });
}

export function listMyLeagues(signal?: AbortSignal): Promise<League[]> {
  return request('/leagues', { signal });
}

export function createLeague(name: string): Promise<League> {
  return request('/leagues', { method: 'POST', body: { name } });
}

export function joinLeague(inviteCode: string): Promise<League> {
  return request('/leagues/join', { method: 'POST', body: { invite_code: inviteCode } });
}

export function renameLeague(leagueId: number, name: string): Promise<League> {
  return request(`/leagues/${leagueId}`, { method: 'PATCH', body: { name } });
}

export function setLeaguePicture(leagueId: number, picture: Blob): Promise<League> {
  return request(`/leagues/${leagueId}/picture`, { method: 'PUT', body: picture });
}

export function removeLeaguePicture(leagueId: number): Promise<League> {
  return request(`/leagues/${leagueId}/picture`, { method: 'DELETE' });
}

export function deleteLeague(leagueId: number): Promise<void> {
  return request(`/leagues/${leagueId}`, { method: 'DELETE' });
}

/** The last person who leaves deletes the league. */
export function leaveLeague(leagueId: number): Promise<void> {
  return request(`/leagues/${leagueId}/leave`, { method: 'POST' });
}

export function getStandings(leagueId: string, signal?: AbortSignal): Promise<Standings> {
  return request(`/leagues/${encodeURIComponent(leagueId)}/standings`, { signal });
}

/** Only for a game that is `revealed`: before that the server refuses. */
export function listLeaguePicks(
  leagueId: number,
  gameId: string,
  signal?: AbortSignal,
): Promise<LeaguePick[]> {
  return request(`/leagues/${leagueId}/games/${encodeURIComponent(gameId)}/picks`, { signal });
}

export function getMyStats(signal?: AbortSignal): Promise<Stats> {
  return request('/me/stats', { signal });
}

export function listMyPicks(
  page: { limit: number; offset: number; earned?: boolean },
  signal?: AbortSignal,
): Promise<PicksPage> {
  const query = new URLSearchParams({ limit: String(page.limit), offset: String(page.offset) });
  if (page.earned) query.set('earned', 'true');
  return request(`/me/picks?${query}`, { signal });
}
