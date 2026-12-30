// An in-memory stand-in for the backend, following ../openapi.yaml. It is a plain function
// from request to response, used by the dev server (mock/plugin.ts) and by the tests.
// Never import it from the app: ESLint blocks that.
import type {
  BotForecast,
  Game,
  League,
  Pick,
  PickRecord,
  PicksPage,
  Player,
  PlayerPage,
  PlayerSummary,
  Points,
  Recap,
  Registration,
  RosterStatus,
  Side,
  StandingRow,
  Stats,
  Team,
  TeamSchedule,
  TeamStanding,
  TeamSummary,
  User,
} from '../src/api/types';
import { BOT_REPORTS, isBotCase, type BotCase } from './botReports.ts';
import { allTimeOf, careerOf, nicknamesOf } from './careers.ts';
import { MOST_LEAGUES, MOST_PEOPLE } from '../src/lib/leagueLimits.ts';
import { DEMO_LEAGUES, friendPick, FRIENDS, FULL_CODE, inviteCode } from './leagues.ts';
import { recapOf } from './recaps.ts';
import { FREE_PLAYERS, rosterOf } from './rosters.ts';
import { tradesOf } from './trades.ts';

export interface MockRequest {
  method: string;
  /** Path after /api, with its query string. */
  url: string;
  /** What the JSON says, or a data: address for a file. */
  body?: unknown;
  session?: string;
}

export interface MockResponse {
  status: number;
  body?: unknown;
  /** A new session id to put in the cookie, or null to clear it. */
  session?: string | null;
}

export interface MockApi {
  handle(request: MockRequest): MockResponse;
  /** Ends every session, as if the cookies had expired. */
  expireSessions(): void;
}

const EMAIL = /^[^@\s]+@[^@\s.]+(\.[^@\s.]+)+$/;

/** An account with a season of picks behind it. New accounts start empty. */
export const DEMO_USER = { email: 'demo@example.com', password: 'demo-player' };

interface MockGame {
  id: string;
  date: string;
  tipoff: number;
  /** When a played game becomes final. */
  end: number;
  offCourt?: 'postponed' | 'cancelled';
  /** It reached this tip-off, and was then delayed or called off. It stays closed for picks. */
  firstTipoff?: number;
  /** A late start: past tip-off and closed for picks, but not live yet. */
  liveAt?: number;
  neutral?: boolean;
  home: string;
  away: string;
  finalScore: [home: number, away: number];
  forecast: BotForecast | null;
  /** When the bot makes its forecast: on game day, unless a game says otherwise. */
  forecastAt: number;
  demoPick?: Side;
}

interface StoredPick {
  side: Side;
  lockedAt: number;
}

interface Account {
  user: User;
  password: string;
  picks: Map<string, StoredPick>;
}

interface MockLeague {
  id: number;
  name: string;
  invite_code: string;
  createdAt: number;
  /** The file itself as a data: address. The real server has a path here. */
  picture: string | null;
  /** In the order they joined. The first one manages the league. */
  members: Account[];
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** 2 MB, as base64. */
const MOST_PICTURE = (2 * 1024 * 1024 * 4) / 3;

// abbreviation: [id, name, wins, losses]
const TEAMS: Record<string, [string, string, number, number]> = {
  BOS: ['2', 'Boston Celtics', 21, 8],
  NY: ['18', 'New York Knicks', 19, 10],
  LAL: ['13', 'Los Angeles Lakers', 17, 12],
  GS: ['9', 'Golden State Warriors', 15, 15],
  DEN: ['7', 'Denver Nuggets', 20, 8],
  OKC: ['25', 'Oklahoma City Thunder', 24, 5],
  MIL: ['15', 'Milwaukee Bucks', 14, 14],
  PHI: ['20', 'Philadelphia 76ers', 12, 16],
  MIN: ['16', 'Minnesota Timberwolves', 18, 11],
  DAL: ['6', 'Dallas Mavericks', 11, 18],
  MIA: ['14', 'Miami Heat', 15, 13],
  CHI: ['4', 'Chicago Bulls', 13, 16],
  SA: ['24', 'San Antonio Spurs', 20, 9],
  PHX: ['21', 'Phoenix Suns', 16, 13],
  POR: ['22', 'Portland Trail Blazers', 11, 18],
  UTAH: ['26', 'Utah Jazz', 6, 23],
  // The older days below use the first 16.
  ATL: ['1', 'Atlanta Hawks', 15, 15],
  NO: ['3', 'New Orleans Pelicans', 8, 22],
  CLE: ['5', 'Cleveland Cavaliers', 18, 12],
  DET: ['8', 'Detroit Pistons', 22, 7],
  HOU: ['10', 'Houston Rockets', 19, 8],
  IND: ['11', 'Indiana Pacers', 7, 22],
  LAC: ['12', 'LA Clippers', 9, 20],
  BKN: ['17', 'Brooklyn Nets', 8, 20],
  ORL: ['19', 'Orlando Magic', 17, 13],
  SAC: ['23', 'Sacramento Kings', 7, 23],
  WSH: ['27', 'Washington Wizards', 5, 23],
  TOR: ['28', 'Toronto Raptors', 18, 13],
  MEM: ['29', 'Memphis Grizzlies', 14, 15],
  CHA: ['30', 'Charlotte Hornets', 10, 20],
};

const EAST = 'ATL BKN BOS CHA CHI CLE DET IND MIA MIL NY ORL PHI TOR WSH'.split(' ');

export function createMockApi(now: () => number = Date.now): MockApi {
  const games = buildSchedule(now());
  /** By email address, in lower case. */
  const accounts = new Map<string, Account>();
  const sessions = new Map<string, Account>();
  let botCase: BotCase = 'ahead';
  /** Nobody gets the window without asking for it. */
  let hasTrades = false;
  /** What each person has closed. */
  const closedTrades = new Map<Account, Set<number>>();
  /** When something was tried that can be guessed, by what it is counted for. */
  const attempts = new Map<string, number[]>();

  /** Refuses when there were too many. `count` adds one. */
  function limit(name: string, most: number, minutes: number) {
    const recent = (attempts.get(name) ?? []).filter((time) => time > now() - minutes * MINUTE);
    const wait = Math.ceil(((recent.at(-most) ?? 0) + minutes * MINUTE - now()) / MINUTE);
    return {
      refusal:
        recent.length < most
          ? null
          : failure(
              429,
              'too_many_attempts',
              `Too many attempts. Try again in ${wait} ${wait === 1 ? 'minute' : 'minutes'}.`,
            ),
      count: () => attempts.set(name, [...recent, now()]),
    };
  }

  const demo = addAccount({ ...DEMO_USER, username: 'demo' }, now() - 90 * 24 * HOUR);
  for (const game of games) {
    if (game.demoPick) {
      demo.picks.set(game.id, { side: game.demoPick, lockedAt: game.tipoff - 2 * HOUR });
    }
  }

  const leagues: MockLeague[] = [];
  let leaguesMade = 0;
  const friends = FRIENDS.map((username, friend) => {
    const email = `friend-${friend}@pick-and-roll.test`;
    const account = addAccount(
      { email, username, password: 'friend-of-demo' },
      now() - 90 * 24 * HOUR,
    );
    games.forEach((game, index) => {
      const side = friendPick(friend, game.id, index);
      if (side) account.picks.set(game.id, { side, lockedAt: game.tipoff - HOUR });
    });
    return account;
  });
  for (const { name, invite_code, daysAgo, friends: others, isMine } of DEMO_LEAGUES) {
    const createdAt = now() - daysAgo * 24 * HOUR;
    const members = others.map((friend) => friends[friend]!);
    addLeague(name, isMine ? [demo, ...members] : [...members, demo], createdAt, invite_code);
  }

  function addLeague(
    name: string,
    members: Account[],
    createdAt = now(),
    invite_code = inviteCode(leaguesMade),
  ): MockLeague {
    leaguesMade += 1;
    const league = { id: leaguesMade, name, invite_code, createdAt, picture: null, members };
    leagues.push(league);
    return league;
  }

  function leagueView(league: MockLeague, me: Account): League {
    const { id, name, invite_code, createdAt, picture, members } = league;
    return {
      id,
      name,
      invite_code,
      member_count: members.length,
      is_manager: members[0] === me,
      created_at: new Date(createdAt).toISOString(),
      picture_url: picture,
    };
  }

  /** The bot as somebody who picks each of these games that it has a forecast for. */
  function botAccount(among: MockGame[]): Account {
    const picks: Account['picks'] = new Map();
    for (const { id, forecast } of among) {
      if (forecast) picks.set(id, { side: forecast.side, lockedAt: 0 });
    }
    return { user: demo.user, password: '', picks };
  }

  /** The results of the picks for these games. The streaks behind the points count every pick. */
  function recordOf(account: Account, among: MockGame[]): PickRecord {
    const picks = among
      .filter(({ id }) => account.picks.has(id))
      .map((game) => pickView(game, account.picks.get(game.id)!, account));
    const correct = picks.filter(({ result }) => result === 'correct').length;
    const wrong = picks.filter(({ result }) => result === 'wrong').length;
    return {
      correct,
      wrong,
      points: picks.reduce((sum, pick) => sum + (pick.points?.total ?? 0), 0),
      accuracy: correct + wrong === 0 ? null : correct / (correct + wrong),
    };
  }

  function statsOf(account: Account): Stats {
    const mine = games.filter(
      (game) => account.picks.has(game.id) && statusAt(game, now()) === 'final',
    );
    const both = mine.filter(({ forecast }) => forecast !== null);
    let streak = 0;
    let best = 0;
    const byTeam = new Map<string, { correct: number; wrong: number }>();
    for (const game of mine) {
      const { side } = account.picks.get(game.id)!;
      const isCorrect = side === winnerOf(game);
      streak = isCorrect ? streak + 1 : 0;
      best = Math.max(best, streak);
      const { correct, wrong } = byTeam.get(game[side]) ?? { correct: 0, wrong: 0 };
      byTeam.set(game[side], {
        correct: correct + (isCorrect ? 1 : 0),
        wrong: wrong + (isCorrect ? 0 : 1),
      });
    }
    const share = ({ correct, wrong }: { correct: number; wrong: number }) =>
      correct / (correct + wrong);
    const [bestTeam] = [...byTeam]
      .filter(([, { correct, wrong }]) => correct > 0 && correct + wrong >= 3)
      .map(([abbreviation, results]) => {
        return { ...teamSummary(abbreviation), ...results };
      })
      .sort((a, b) => share(b) - share(a) || b.correct - a.correct || a.name.localeCompare(b.name));
    return {
      me: recordOf(account, mine),
      same_games: { me: recordOf(account, both), bot: recordOf(botAccount(both), both) },
      current_streak: streak,
      best_streak: best,
      best_team: bestTeam ?? null,
    };
  }

  /** All picks count, also from before the league. */
  function standingsOf(league: MockLeague, me: Account): StandingRow[] {
    const bot = botAccount(games);
    const rows = [...league.members, bot].map((member) => ({
      username: member === bot ? 'Sixth Man' : member.user.username,
      is_bot: member === bot,
      is_me: member === me,
      record: recordOf(member, games),
    }));
    return rows
      .map((row) => ({
        rank: 1 + rows.filter(({ record }) => record.points > row.record.points).length,
        ...row,
      }))
      .sort(
        (a, b) =>
          a.rank - b.rank ||
          (b.record.accuracy ?? -1) - (a.record.accuracy ?? -1) ||
          a.username.localeCompare(b.username),
      );
  }

  function handleLeagues(
    method: string,
    pathname: string,
    body: unknown,
    account: Account,
  ): MockResponse | null {
    const mine = leagues.filter(({ members }) => members.includes(account));
    const tooMany = () =>
      failure(409, 'too_many_leagues', `You can be in ${MOST_LEAGUES} leagues at the same time.`);
    const field = (name: string, most: number): string | MockResponse => {
      const value = ((body ?? {}) as Record<string, unknown>)[name];
      const text = typeof value === 'string' ? value.trim() : '';
      if (text !== '' && [...text].length <= most) return text;
      const detail = [issue(name, `String should have between 1 and ${most} characters`)];
      return { status: 422, body: { detail } };
    };

    if (pathname === '/leagues' && method === 'GET') {
      return { status: 200, body: mine.toReversed().map((league) => leagueView(league, account)) };
    }
    if (pathname === '/leagues' && method === 'POST') {
      const name = field('name', 50);
      if (typeof name !== 'string') return name;
      if (mine.length >= MOST_LEAGUES) return tooMany();
      return { status: 201, body: leagueView(addLeague(name, [account]), account) };
    }
    if (pathname === '/leagues/join' && method === 'POST') {
      const text = field('invite_code', 20);
      if (typeof text !== 'string') return text;
      const code = text.toUpperCase().replace(/[\s-]/g, '');
      const full = () => failure(409, 'league_full', 'This league is full.');
      if (code === FULL_CODE) return full();
      const wrongCodes = limit(`code ${account.user.id}`, 20, 60);
      if (wrongCodes.refusal) return wrongCodes.refusal;
      const league = leagues.find(({ invite_code }) => invite_code === code);
      if (!league) {
        wrongCodes.count();
        return failure(404, 'not_found', 'No league has that code.');
      }
      if (!league.members.includes(account)) {
        if (league.members.length >= MOST_PEOPLE) return full();
        if (mine.length >= MOST_LEAGUES) return tooMany();
        league.members.push(account);
      }
      return { status: 200, body: leagueView(league, account) };
    }

    const [, id, rest = ''] = /^\/leagues\/([^/]+)(?:\/(.+))?$/.exec(pathname) ?? [];
    if (id === undefined) return null;
    if (!/^\d+$/.test(id)) {
      return { status: 422, body: { detail: [issue('league_id', 'Input should be an integer')] } };
    }
    const league = mine.find((one) => one.id === Number(id));
    if (!league) return failure(404, 'not_found', 'That league does not exist.');
    const notManager = () =>
      league.members[0] === account
        ? null
        : failure(403, 'not_manager', 'Only the manager of the league can do that.');
    if (rest === 'picture' && (method === 'PUT' || method === 'DELETE')) {
      const refusal = notManager();
      if (refusal) return refusal;
      const file = method === 'PUT' ? String(body) : null;
      if (file !== null && file.length > MOST_PICTURE) {
        return failure(413, 'picture_too_large', 'A picture can have at most 2 MB.');
      }
      if (file !== null && !/^data:image\/(jpeg|png|webp);base64,./.test(file)) {
        return failure(400, 'bad_picture', 'That is not a picture we can read.');
      }
      league.picture = file;
      return { status: 200, body: leagueView(league, account) };
    }
    if (rest === '' && (method === 'PATCH' || method === 'DELETE')) {
      const refusal = notManager();
      if (refusal) return refusal;
      if (method === 'DELETE') {
        leagues.splice(leagues.indexOf(league), 1);
        return { status: 204 };
      }
      const name = field('name', 50);
      if (typeof name !== 'string') return name;
      league.name = name;
      return { status: 200, body: leagueView(league, account) };
    }
    if (rest === 'leave' && method === 'POST') {
      league.members.splice(league.members.indexOf(account), 1);
      if (league.members.length === 0) leagues.splice(leagues.indexOf(league), 1);
      return { status: 204 };
    }
    if (method !== 'GET') return null;
    if (rest === 'standings') {
      const rows = standingsOf(league, account);
      return { status: 200, body: { league: leagueView(league, account), rows } };
    }
    const gameId = /^games\/([^/]+)\/picks$/.exec(rest)?.[1];
    if (gameId === undefined) return null;
    const game = games.find((one) => one.id === decodeURIComponent(gameId));
    if (!game) return failure(404, 'not_found', 'That game does not exist.');
    if (!isRevealed(game)) {
      return failure(409, 'not_started', 'Friends’ picks are shown once the game starts.');
    }
    const picks = league.members
      .filter(({ picks }) => picks.has(game.id))
      .map(({ user, picks }) => ({ username: user.username, side: picks.get(game.id)!.side }))
      .sort((a, b) => a.username.localeCompare(b.username));
    return { status: 200, body: picks };
  }

  function addAccount(
    { email, username, password }: Registration,
    createdAt: number = now(),
  ): Account {
    const created_at = new Date(createdAt).toISOString();
    const user = { id: accounts.size + 1, username, email, created_at };
    const account = { user, password, picks: new Map() };
    accounts.set(email, account);
    return account;
  }

  function startSession(account: Account, status: number): MockResponse {
    const session = crypto.randomUUID();
    sessions.set(session, account);
    return { status, body: account.user, session };
  }

  function isOpen(game: MockGame): boolean {
    return statusAt(game, now()) === 'scheduled' && !isRevealed(game);
  }

  function isRevealed({ offCourt, firstTipoff, tipoff }: MockGame): boolean {
    if (firstTipoff !== undefined) return now() >= firstTipoff;
    return !offCourt && now() >= tipoff;
  }

  function view(game: MockGame, account: Account): Game {
    const status = statusAt(game, now());
    const started = status === 'live' || status === 'final';
    const picked = account.picks.get(game.id);
    const [homeScore, awayScore] = scoreAt(game, now());
    return {
      id: game.id,
      date: game.date,
      tipoff_at: new Date(game.tipoff).toISOString(),
      status,
      picks_open: isOpen(game),
      revealed: isRevealed(game),
      neutral_site: game.neutral ?? false,
      home: team(game.home),
      away: team(game.away),
      home_score: started ? homeScore : null,
      away_score: started ? awayScore : null,
      winner: status === 'final' ? winnerOf(game) : null,
      pick: picked ? pickView(game, picked, account) : null,
      bot: (picked || isRevealed(game)) && now() >= game.forecastAt ? game.forecast : null,
    };
  }

  function pickView(game: MockGame, picked: StoredPick, account: Account): Pick {
    const status = statusAt(game, now());
    const base = { side: picked.side, locked_at: new Date(picked.lockedAt).toISOString() };
    if (status !== 'final' && status !== 'cancelled') {
      return { ...base, result: 'pending', points: null, streak: null, points_after: null };
    }
    // Like the backend: everything up to this game, in the order of tip-off.
    const { earned, streak, points_after } = historyOf(account).get(game.id)!;
    const result =
      status === 'cancelled' ? 'void' : picked.side === winnerOf(game) ? 'correct' : 'wrong';
    return { ...base, result, points: earned, streak, points_after };
  }

  function historyOf(account: Account) {
    const history = new Map<string, { earned: Points; streak: number; points_after: number }>();
    let streak = 0;
    let points_after = 0;
    for (const game of games) {
      const picked = account.picks.get(game.id);
      const status = statusAt(game, now());
      if (!picked || (status !== 'final' && status !== 'cancelled')) continue;
      let earned = points(0, 0, 0);
      if (status === 'final') {
        const isCorrect = picked.side === winnerOf(game);
        streak = isCorrect ? streak + 1 : 0;
        if (isCorrect) earned = points(10, isUpset(game, picked) ? 5 : 0, streak >= 3 ? 2 : 0);
      }
      points_after += earned.total;
      history.set(game.id, { earned, streak, points_after });
    }
    return history;
  }

  function isUpset({ forecast }: MockGame, { side }: StoredPick): boolean {
    if (!forecast) return false;
    const homeChance = forecast.home_win_probability;
    return (side === 'home' ? homeChance : 1 - homeChance) < 0.4;
  }

  /** The body of a login, or of a registration when `withUsername` is set. */
  function credentials(body: unknown, withUsername: boolean): Registration | MockResponse {
    const { email, username, password } = (body ?? {}) as Record<string, unknown>;
    const detail = [];
    if (typeof email !== 'string' || email.length > 254 || !EMAIL.test(email)) {
      detail.push(issue('email', `String should match pattern '${EMAIL.source}'`));
    }
    if (!withUsername) {
      // Logging in doesn't ask for it.
    } else if (typeof username !== 'string' || !/^[A-Za-z0-9_]{3,20}$/.test(username)) {
      detail.push(issue('username', "String should match pattern '^[A-Za-z0-9_]{3,20}$'"));
    }
    if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
      detail.push(issue('password', 'String should have between 8 and 128 characters'));
    }
    if (detail.length > 0) return { status: 422, body: { detail } };
    return {
      email: (email as string).toLowerCase(),
      username: username as string,
      password: password as string,
    };
  }

  function handle({ method, url, body, session }: MockRequest): MockResponse {
    const { pathname, searchParams } = new URL(url, 'http://mock.test');
    const route = `${method} ${pathname}`;

    if (route === 'GET /health') return { status: 200, body: { status: 'ok', sample_data: true } };

    // Not in the contract: opening this address picks which bot report the mock gives.
    const wanted = /^GET \/mock\/bot\/(.+)$/.exec(route)?.[1];
    if (wanted !== undefined) {
      if (!isBotCase(wanted)) {
        const cases = Object.keys(BOT_REPORTS).join(', ');
        return failure(404, 'not_found', `Use one of: ${cases}.`);
      }
      botCase = wanted;
      return { status: 200, body: { bot_report: botCase } };
    }

    // The same for trades. Opening it again also brings back what was closed.
    if (route === 'GET /mock/trades/some' || route === 'GET /mock/trades/none') {
      hasTrades = pathname.endsWith('some');
      closedTrades.clear();
      return { status: 200, body: { trades: hasTrades } };
    }

    if (route === 'POST /auth/register') {
      const input = credentials(body, true);
      if ('status' in input) return input;
      const accountsMade = limit('register', 30, 60);
      if (accountsMade.refusal) return accountsMade.refusal;
      accountsMade.count();
      if (accounts.has(input.email)) {
        return failure(409, 'email_taken', 'That email address already has an account.');
      }
      if ([...accounts.values()].some(({ user }) => user.username === input.username)) {
        return failure(409, 'username_taken', 'That username is taken.');
      }
      return startSession(addAccount(input), 201);
    }

    if (route === 'POST /auth/login') {
      const input = credentials(body, false);
      if ('status' in input) return input;
      // The same for an email address without an account.
      const wrongPasswords = limit(`login ${input.email}`, 10, 15);
      if (wrongPasswords.refusal) return wrongPasswords.refusal;
      const account = accounts.get(input.email);
      if (!account || account.password !== input.password) {
        wrongPasswords.count();
        return failure(401, 'invalid_credentials', 'Wrong email or password.');
      }
      return startSession(account, 200);
    }

    const account = session === undefined ? undefined : sessions.get(session);
    if (!account) return failure(401, 'not_authenticated', 'Log in to continue.');

    if (route === 'POST /auth/logout') {
      sessions.delete(session!);
      return { status: 204, session: null };
    }

    if (route === 'POST /auth/password') {
      const input = (body ?? {}) as Record<string, unknown>;
      const { current_password: current, new_password: next } = input;
      const detail = [];
      if (typeof current !== 'string' || current.length < 1 || current.length > 128) {
        detail.push(issue('current_password', 'String should have between 1 and 128 characters'));
      }
      if (typeof next !== 'string' || next.length < 8 || next.length > 128) {
        detail.push(issue('new_password', 'String should have between 8 and 128 characters'));
      }
      if (detail.length > 0) return { status: 422, body: { detail } };
      const wrongPasswords = limit(`password ${account.user.id}`, 10, 15);
      if (wrongPasswords.refusal) return wrongPasswords.refusal;
      if (current !== account.password) {
        wrongPasswords.count();
        return failure(400, 'wrong_password', 'That is not your current password.');
      }
      account.password = next as string;
      for (const [id, owner] of sessions) {
        if (owner === account && id !== session) sessions.delete(id);
      }
      return { status: 204 };
    }

    if (route === 'GET /auth/me') return { status: 200, body: account.user };

    if (route === 'GET /games') {
      const date = searchParams.get('date') ?? easternDate(now());
      if (!isDate(date)) {
        return { status: 422, body: { detail: [issue('date', 'Input should be a valid date')] } };
      }
      const day = games.filter((game) => game.date === date).map((game) => view(game, account));
      const has_schedule = date >= games[0]!.date && date <= games.at(-1)!.date;
      return { status: 200, body: { date, games: day, has_schedule } };
    }

    if (route === 'GET /recap') {
      const finished = [
        ...new Set(games.filter((one) => statusAt(one, now()) === 'final').map(({ date }) => date)),
      ].sort();
      const date = searchParams.get('date') ?? finished.at(-1) ?? easternDate(now());
      if (!isDate(date)) {
        return { status: 422, body: { detail: [issue('date', 'Input should be a valid date')] } };
      }
      const body: Recap = {
        date,
        previous_date: finished.findLast((one) => one < date) ?? null,
        next_date: finished.find((one) => one > date) ?? null,
        has_schedule: date >= games[0]!.date && date <= games.at(-1)!.date,
        games: games
          .filter((game) => game.date === date)
          .map((game) => recapOf(view(game, account), now())),
      };
      return { status: 200, body };
    }

    if (route === 'GET /me/picks') {
      const limit = Number(searchParams.get('limit') ?? 20);
      const offset = Number(searchParams.get('offset') ?? 0);
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
        return { status: 422, body: { detail: [issue('limit', 'Input should be 1 to 100')] } };
      }
      if (!Number.isInteger(offset) || offset < 0) {
        return { status: 422, body: { detail: [issue('offset', 'Input should be 0 or more')] } };
      }
      const onlyEarned = searchParams.get('earned') ?? 'false';
      if (onlyEarned !== 'true' && onlyEarned !== 'false') {
        return { status: 422, body: { detail: [issue('earned', 'Input should be a boolean')] } };
      }
      const history = historyOf(account);
      const picked = games
        .filter((game) => account.picks.has(game.id))
        .filter(({ id }) => onlyEarned === 'false' || (history.get(id)?.earned.total ?? 0) > 0)
        .reverse();
      const page = picked.slice(offset, offset + limit).map((game) => view(game, account));
      const earned = [...history.values()].map((entry) => entry.earned);
      const source = (kind: 'base' | 'upset' | 'heat_check') => ({
        count: earned.filter((one) => one[kind] > 0).length,
        points: earned.reduce((sum, one) => sum + one[kind], 0),
      });
      const body: PicksPage = {
        total: picked.length,
        points: earned.reduce((sum, { total }) => sum + total, 0),
        sources: {
          correct_picks: source('base'),
          upsets: source('upset'),
          heat_checks: source('heat_check'),
        },
        games: page,
      };
      return { status: 200, body };
    }

    if (route === 'GET /me/stats') return { status: 200, body: statsOf(account) };

    if (route === 'GET /bot/report') {
      const report = BOT_REPORTS[botCase];
      return report
        ? { status: 200, body: report }
        : failure(404, 'not_measured', 'The bot has not been measured yet.');
    }

    if (route === 'GET /teams') {
      return { status: 200, body: [...standings('east'), ...standings('west')] };
    }

    const teamId = /^\/teams\/([^/]+)$/.exec(pathname)?.[1];
    if (teamId !== undefined && method === 'GET') {
      const found = Object.keys(TEAMS).find((key) => TEAMS[key]![0] === teamId);
      if (!found) return failure(404, 'not_found', 'That team does not exist.');
      const { wins, losses } = team(found);
      const body = { team: teamSummary(found), wins, losses, ...rosterOf(found, now()) };
      return { status: 200, body };
    }

    const scheduleId = /^\/teams\/([^/]+)\/games$/.exec(pathname)?.[1];
    if (scheduleId !== undefined && method === 'GET') {
      const found = Object.keys(TEAMS).find((key) => TEAMS[key]![0] === scheduleId);
      if (!found) return failure(404, 'not_found', 'That team does not exist.');
      const own = games.filter(({ home, away }) => home === found || away === found);
      // The mock's schedule ends in three days.
      const body: TeamSchedule = {
        team: teamSummary(found),
        is_complete: false,
        games: own.map((game) => view(game, account)),
      };
      return { status: 200, body };
    }

    if (route === 'GET /trades/news') {
      const closed = closedTrades.get(account);
      const trades = hasTrades ? tradesOf(now(), teamSummary) : [];
      return { status: 200, body: { trades: trades.filter(({ id }) => !closed?.has(id)) } };
    }

    if (route === 'POST /trades/news/close') {
      // Every trade here stays at version 1.
      const { trades } = body as { trades: { id: number; version: number }[] };
      const closed = trades.filter(({ version }) => version === 1).map(({ id }) => id);
      closedTrades.set(account, new Set([...(closedTrades.get(account) ?? []), ...closed]));
      return { status: 204 };
    }

    if (route === 'GET /players') {
      const summary = (
        { id, name, photo_url, jersey, position }: Player,
        roster_status: RosterStatus,
        team_id: string | null,
      ): PlayerSummary => ({ id, name, photo_url, jersey, position, roster_status, team_id });
      const players = [
        ...Object.keys(TEAMS).flatMap((key) =>
          rosterOf(key, now()).players.map((one) => summary(one, 'on_team', TEAMS[key]![0])),
        ),
        ...FREE_PLAYERS.map(({ player, roster_status }) => summary(player, roster_status, null)),
      ];
      players.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
      return { status: 200, body: players };
    }

    const playerId = /^\/players\/([^/]+)$/.exec(pathname)?.[1];
    if (playerId !== undefined && method === 'GET') {
      const id = decodeURIComponent(playerId);
      const abbreviation = id.split('-')[0]!;
      const free = FREE_PLAYERS.find(({ player }) => player.id === id);
      const player =
        abbreviation in TEAMS
          ? rosterOf(abbreviation, now()).players.find((one) => one.id === id)
          : free?.player;
      if (!player) return failure(404, 'not_found', 'That player does not exist.');
      const { name, photo_url, jersey, position, availability } = player;
      const career = careerOf(player, free ? null : abbreviation, teamSummary);
      const career_updated_at = career && new Date(now() - 2 * HOUR).toISOString();
      const body: PlayerPage = {
        id,
        name,
        photo_url,
        jersey,
        position,
        roster_status: free?.roster_status ?? 'on_team',
        team: free ? null : teamSummary(abbreviation),
        availability: free ? null : availability,
        nicknames: nicknamesOf(id),
        all_time: allTimeOf(id),
        career,
        career_updated_at,
      };
      return { status: 200, body };
    }

    const answer = handleLeagues(method, pathname, body, account);
    if (answer) return answer;

    const match = /^\/games\/([^/]+)(\/pick)?$/.exec(pathname);
    const isPick = match?.[2] !== undefined;
    if (match && method === (isPick ? 'POST' : 'GET')) {
      const game = games.find(({ id }) => id === decodeURIComponent(match[1]!));
      if (!game) return failure(404, 'not_found', 'That game does not exist.');
      if (!isPick) return { status: 200, body: view(game, account) };

      const side = ((body ?? {}) as Record<string, unknown>).side;
      if (side !== 'home' && side !== 'away') {
        return {
          status: 422,
          body: { detail: [issue('side', "Input should be 'home' or 'away'")] },
        };
      }
      if (account.picks.has(game.id)) {
        return failure(409, 'already_picked', 'You already picked this game.');
      }
      if (!isOpen(game)) {
        return failure(409, 'game_locked', 'This game is locked.');
      }
      account.picks.set(game.id, { side, lockedAt: now() });
      return { status: 201, body: view(game, account) };
    }

    return failure(404, 'not_found', 'The mock has no such page.');
  }

  return { handle, expireSessions: () => sessions.clear() };
}

// --- The schedule: every state the app has to show, placed around "now" ---

function buildSchedule(now: number): MockGame[] {
  const today = easternDate(now);
  const lastMinute = easternTime(today, 23, 59);
  const games: MockGame[] = [];

  function add(
    id: string,
    offset: number,
    tipoff: number,
    [away, home]: [string, string],
    finalScore: [home: number, away: number],
    homeChance: number | null,
    { highRated, ...extra }: Partial<MockGame> & { highRated?: 'underdog' } = {},
  ) {
    const date = shift(today, offset);
    games.push({
      id,
      date,
      tipoff,
      end: tipoff + 2.5 * HOUR,
      home,
      away,
      finalScore,
      forecast:
        homeChance === null ? null : forecast(home, away, homeChance, extra.neutral, highRated),
      forecastAt: easternTime(date, 0, 0),
      ...extra,
    });
  }
  const at = (offset: number, hour: number, minute = 0) =>
    easternTime(shift(today, offset), hour, minute);
  const soon = (minutes: number) => Math.min(now + minutes * MINUTE, lastMinute);

  // Older days: enough picks for more than one page.
  const names = Object.keys(TEAMS);
  for (let day = 20; day >= 2; day -= 1) {
    for (const slot of [0, 1]) {
      const n = day * 2 + slot;
      const pair: [string, string] = [names[n % 16]!, names[(n + 5) % 16]!];
      const homeWon = n % 3 !== 0;
      add(
        `old-${day}-${slot}`,
        -day,
        at(-day, 19 + slot * 2),
        pair,
        homeWon ? [112 + (n % 9), 101 + (n % 7)] : [98 + (n % 8), 109 + (n % 6)],
        0.45 + (n % 5) * 0.08,
        // The newest one is wrong, so yesterday starts a new streak.
        { demoPick: n === 5 ? 'away' : n % 4 === 0 ? 'away' : 'home' },
      );
    }
  }

  // Yesterday: every kind of result.
  add('y-correct', -1, at(-1, 19), ['CHI', 'BOS'], [118, 104], 0.71, { demoPick: 'home' });
  add('y-upset', -1, at(-1, 19, 30), ['DAL', 'MIN'], [103, 109], 0.72, { demoPick: 'away' });
  add('y-heat', -1, at(-1, 20), ['PHI', 'NY'], [121, 110], 0.66, { demoPick: 'home' });
  add('y-wrong', -1, at(-1, 20, 30), ['OKC', 'SA'], [117, 113], 0.44, { demoPick: 'away' });
  add('y-skipped', -1, at(-1, 21), ['UTAH', 'DEN'], [126, 99], 0.88);
  add('y-no-forecast', -1, at(-1, 21, 30), ['POR', 'PHX'], [108, 101], null, {
    demoPick: 'home',
  });
  add('y-postponed', -1, at(-1, 22), ['MIA', 'MIL'], [0, 0], 0.52, {
    offCourt: 'postponed',
    demoPick: 'home',
  });
  add('y-cancelled', -1, at(-1, 22, 30), ['GS', 'LAL'], [0, 0], 0.57, {
    offCourt: 'cancelled',
    demoPick: 'home',
  });

  // Today.
  add('t-final', 0, now - 4 * HOUR, ['MIA', 'PHI'], [97, 105], 0.497);
  add('t-live-picked', 0, now - 80 * MINUTE, ['NY', 'BOS'], [114, 109], 0.64, {
    end: now + 8 * HOUR,
    demoPick: 'away',
  });
  add('t-live', 0, now - 60 * MINUTE, ['CHI', 'MIL'], [102, 111], 0.58, {
    end: now + 8 * HOUR,
    highRated: 'underdog',
  });
  // The box of every other game: a right and a wrong pick, a pick ahead, a late start, a cancellation.
  add('t-correct', 0, now - 4.5 * HOUR, ['DET', 'IND'], [99, 121], 0.21, { demoPick: 'away' });
  add('t-wrong', 0, now - 3.5 * HOUR, ['TOR', 'CLE'], [103, 110], 0.6, { demoPick: 'home' });
  add('t-due', 0, now - 4 * MINUTE, ['BKN', 'ORL'], [112, 98], 0.81, {
    liveAt: now + 30 * MINUTE,
  });
  add('t-picked', 0, soon(100), ['HOU', 'MEM'], [106, 117], 0.34, { demoPick: 'away' });
  add('t-cancelled', 0, soon(140), ['WSH', 'CHA'], [0, 0], 0.7, { offCourt: 'cancelled' });
  // Tips off two minutes after the start and is final three minutes later.
  add('t-soon', 0, soon(2), ['DAL', 'OKC'], [104, 108], 0.97, { end: soon(2) + 3 * MINUTE });
  add('t-scheduled', 0, soon(90), ['LAL', 'GS'], [112, 115], 0.51);
  add('t-no-forecast', 0, soon(120), ['POR', 'DEN'], [119, 102], null);
  add('t-postponed', 0, soon(150), ['UTAH', 'MIN'], [0, 0], 0.86, { offCourt: 'postponed' });
  // Both tipped off once, so they are closed for good.
  add('t-delayed', 0, soon(200), ['ATL', 'SAC'], [105, 99], 0.55, {
    firstTipoff: now - 50 * MINUTE,
  });
  add('t-stopped', 0, soon(210), ['LAC', 'NO'], [0, 0], 0.45, {
    offCourt: 'postponed',
    firstTipoff: now - 40 * MINUTE,
  });
  add('t-neutral', 0, soon(180), ['SA', 'PHX'], [107, 116], 0.5, { neutral: true });

  // Picked ahead: the forecast appears a minute after the start. The real bot waits for game day.
  add('n-waiting', 1, at(1, 18), ['MIN', 'OKC'], [109, 104], 0.62, {
    demoPick: 'home',
    forecastAt: now + MINUTE,
  });

  // Tomorrow has games, the day after is empty, and then the schedule goes on.
  add('n-1', 1, at(1, 19), ['BOS', 'PHI'], [101, 113], 0.31);
  add('n-2', 1, at(1, 20), ['MIL', 'CHI'], [108, 111], 0.47);
  add('n-3', 1, at(1, 22, 30), ['DEN', 'LAL'], [110, 119], 0.42);
  add('n-4', 3, at(3, 19, 30), ['OKC', 'NY'], [106, 112], 0.45);

  return games.sort((a, b) => a.tipoff - b.tipoff || a.id.localeCompare(b.id));
}

/** Reasons as long as the real ones, up to about 110 characters. */
function forecast(
  home: string,
  away: string,
  homeChance: number,
  neutral = false,
  highRated?: 'underdog',
): BotForecast {
  const side = homeChance >= 0.5 ? 'home' : 'away';
  const nameOf = (abbreviation: string) => TEAMS[abbreviation]![1];
  const favourite = nameOf(side === 'home' ? home : away);
  const other = nameOf(side === 'home' ? away : home);
  const reasons = [
    highRated
      ? `The ${other} have the higher rating, but they also played yesterday and that costs them more.`
      : `The ${favourite} have the higher rating, from winning more often and against stronger teams.`,
  ];
  if (!neutral) {
    reasons.push(
      side === 'home'
        ? `The ${favourite} play at home, and home teams win more often than not.`
        : `The ${other} play at home, but that doesn't make up for the difference between the teams.`,
    );
  }
  if (!highRated) {
    reasons.push(
      `The ${other} also played yesterday, and tired teams usually play a little worse.`,
    );
  }
  return { side, home_win_probability: homeChance, reasons };
}

function statusAt(game: MockGame, now: number): Game['status'] {
  if (game.offCourt) return game.offCourt;
  if (now < (game.liveAt ?? game.tipoff)) return 'scheduled';
  return now < game.end ? 'live' : 'final';
}

function scoreAt(game: MockGame, now: number): [number, number] {
  const played = Math.min(1, Math.max(0, (now - game.tipoff) / (game.end - game.tipoff)));
  return [Math.round(game.finalScore[0] * played), Math.round(game.finalScore[1] * played)];
}

function winnerOf(game: MockGame): Side {
  return game.finalScore[0] > game.finalScore[1] ? 'home' : 'away';
}

function team(abbreviation: string): Team {
  const [id, name, wins, losses] = TEAMS[abbreviation]!;
  return { id, abbreviation, name, logo_url: logoOf(abbreviation), wins, losses };
}

function teamSummary(abbreviation: string): TeamSummary {
  const { id, name, logo_url } = team(abbreviation);
  return { id, abbreviation, name, logo_url };
}

/** One conference in order. Equal percentages share a place: 1, 2, 2, 4. */
function standings(conference: TeamStanding['conference']): TeamStanding[] {
  const share = ({ wins, losses }: Team) => wins / (wins + losses);
  const teams = Object.keys(TEAMS)
    .filter((key) => EAST.includes(key) === (conference === 'east'))
    .map(team);
  return teams
    .map((one) => ({
      ...one,
      conference,
      rank: 1 + teams.filter((other) => share(other) > share(one)).length,
    }))
    .sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));
}

/** The same links as the backend's, except for Utah: that one is broken to show the fallback. */
function logoOf(abbreviation: string): string {
  if (abbreviation === 'UTAH') return '/api/mock/broken-logo.png';
  const image = `/i/teamlogos/nba/500/${abbreviation.toLowerCase()}.png`;
  return `https://a.espncdn.com/combiner/i?img=${image}&w=96&h=96`;
}

function points(base: 0 | 10, upset: 0 | 5, heatCheck: 0 | 2): Points {
  return { base, upset, heat_check: heatCheck, total: base + upset + heatCheck };
}

function failure(status: number, code: string, message: string): MockResponse {
  return { status, body: { code, message } };
}

function issue(field: string, msg: string) {
  return { loc: ['body', field], msg, type: 'value_error' };
}

// --- US Eastern time ---

const easternClock = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const easternHour = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/New_York',
  hour: '2-digit',
  hourCycle: 'h23',
});

export function easternDate(time: number): string {
  return easternClock.format(time);
}

function easternTime(date: string, hour: number, minute: number): number {
  const standard = Date.parse(`${date}T00:00:00Z`) + (hour + 5) * HOUR + minute * MINUTE;
  return Number(easternHour.format(standard)) === hour ? standard : standard - HOUR;
}

function shift(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 24 * HOUR).toISOString().slice(0, 10);
}

function isDate(value: string): boolean {
  const time = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value);
}
