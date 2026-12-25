import { Fragment, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { listPlayers, listTeams } from '../api/client';
import { describeError } from '../api/errors';
import type { TeamStanding, TeamSummary } from '../api/types';
import { ErrorNotice } from '../components/ErrorNotice';
import { FoundPlayers } from '../components/FoundPlayers';
import { Loading } from '../components/Loading';
import { TeamLogo } from '../components/RoundImage';
import { WayBack } from '../components/WayBack';
import { findPlayers, searchWords } from '../lib/playerSearch';
import { useLoad } from '../lib/useLoad';
import { useVisibleRefresh } from '../lib/useVisibleRefresh';
import { useReturnToPlace } from '../lib/wayBack';

const REFRESH_MS = 5 * 60_000;
const MOST_PLAYERS = 20;
const CONFERENCES = [
  { key: 'east', label: 'East' },
  { key: 'west', label: 'West' },
] as const;
/** The NBA's rule, by place in the conference. */
const GROUPS = [
  { key: 'playoffs', label: 'Playoffs', from: 1, to: 6 },
  { key: 'play-in', label: 'Play-in', from: 7, to: 10 },
  { key: 'out', label: 'Out', from: 11, to: 15 },
] as const;

export function TeamsPage() {
  const { data: teams, error, refresh } = useLoad(listTeams);
  // The order changes with every finished game.
  useVisibleRefresh(refresh, REFRESH_MS);
  const [params, setParams] = useSearchParams();
  const playerQuery = params.get('player') ?? '';
  // One search at a time, also for an address with both.
  const query = playerQuery === '' ? (params.get('q') ?? '') : '';
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const found = teams?.filter(({ name, abbreviation }) => {
    const text = `${name} ${abbreviation}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });

  // About 500 players, so only for somebody who starts to look for one.
  const [wantsPlayers, setWantsPlayers] = useState(playerQuery !== '');
  const {
    data: players,
    error: playersError,
    refresh: loadPlayers,
  } = useLoad(listPlayers, wantsPlayers);
  const playerWords = searchWords(playerQuery);
  const isPlayerSearch = playerWords.length > 0;
  const foundPlayers = isPlayerSearch && players ? findPlayers(players, playerWords) : [];
  // Coming back from a player: return to that row.
  useReturnToPlace(teams !== undefined && players !== undefined);

  /** Each search empties the other. */
  function search(name: 'q' | 'player', text: string) {
    setParams(text === '' ? {} : { [name]: text }, { replace: true });
  }

  return (
    <>
      <title>Teams | Pick & Roll</title>
      <div className="hero">
        <WayBack />
        <h1>Teams</h1>
        <p className="hero-date">See who is playing, how well, and who is hurt.</p>
        {teams && teams.length > 0 && (
          <>
            <div className="searches">
              <div className="team-search">
                <label htmlFor="team-search">Find a team</label>
                <input
                  id="team-search"
                  type="search"
                  autoComplete="off"
                  value={query}
                  onChange={({ target }) => search('q', target.value)}
                />
              </div>
              <div className="team-search">
                <label htmlFor="player-search">Find a player</label>
                <input
                  id="player-search"
                  type="search"
                  autoComplete="off"
                  value={playerQuery}
                  onFocus={() => setWantsPlayers(true)}
                  onChange={({ target }) => {
                    setWantsPlayers(true);
                    search('player', target.value);
                  }}
                />
              </div>
            </div>
            <p className="search-status" role="status">
              {isPlayerSearch
                ? players && players.length > 0 && describePlayers(foundPlayers.length)
                : words.length > 0 &&
                  (found?.length === 0
                    ? 'No team matches. Try a city, a nickname or letters like NY.'
                    : `${found?.length} of ${teams.length} teams`)}
            </p>
          </>
        )}
      </div>

      {!teams && !error && <Loading label="Loading teams" />}
      {!teams && error !== null && <ErrorNotice error={error} onRetry={() => void refresh()} />}

      {teams && error !== null && (
        <div className="notice notice-slim" role="status">
          <p>This page may be out of date. {describeError(error)}</p>
          <button type="button" className="button" onClick={() => void refresh()}>
            Refresh
          </button>
        </div>
      )}

      {teams?.length === 0 && (
        <div className="notice">
          <h2>No teams have loaded yet</h2>
          <button type="button" className="button" onClick={() => void refresh()}>
            Check again
          </button>
        </div>
      )}
      {isPlayerSearch && teams && teams.length > 0 && (
        <>
          {!players && playersError === null && <Loading label="Loading players" />}
          {!players && playersError !== null && (
            <ErrorNotice error={playersError} onRetry={() => void loadPlayers()} />
          )}
          {players?.length === 0 && (
            <div className="notice">
              <h2>No players have loaded yet</h2>
              <button type="button" className="button" onClick={() => void loadPlayers()}>
                Check again
              </button>
            </div>
          )}
          {foundPlayers.length > 0 && (
            <FoundPlayers players={foundPlayers.slice(0, MOST_PLAYERS)} teams={teams} />
          )}
        </>
      )}
      {!isPlayerSearch &&
        teams &&
        found &&
        found.length > 0 &&
        (hasStandings(teams) && hasStandings(found) ? (
          <Standings teams={teams} found={found} />
        ) : (
          <PlainList teams={found} />
        ))}
    </>
  );
}

function describePlayers(count: number): string {
  if (count === 0) return 'No player matches. Check the spelling.';
  if (count > MOST_PLAYERS) {
    return `${MOST_PLAYERS} of ${count} players. Keep typing to see fewer.`;
  }
  return count === 1 ? '1 player' : `${count} players`;
}

/** False for the answer of a backend from before the standings. */
function hasStandings(teams: TeamStanding[] | TeamSummary[]): teams is TeamStanding[] {
  return teams.every((team) => 'conference' in team);
}

const teamPath = ({ id }: TeamSummary) => `/teams/${encodeURIComponent(id)}`;

const hasPlayed = ({ wins, losses }: TeamStanding) => wins + losses > 0;

/** Places and order are the server's, also while a search hides some of the teams. */
function Standings({ teams, found }: { teams: TeamStanding[]; found: TeamStanding[] }) {
  return (
    <>
      <div className="conferences">
        {CONFERENCES.map(({ key, label }) => {
          const inConference = ({ conference }: TeamStanding) => conference === key;
          return (
            <Conference
              key={key}
              id={`conference-${key}`}
              label={label}
              teams={found.filter(inConference)}
              // Before the first result everybody shares first place.
              isGrouped={teams.filter(inConference).some(hasPlayed)}
            />
          );
        })}
      </div>
      <div className="painted">
        <p>
          Ordered by winning percentage. Equal teams share a place; the NBA's own tie-break rules
          are not used.
          {teams.some(hasPlayed) && ' Places 1 to 6 go to the playoffs, 7 to 10 to the play-in.'}
        </p>
      </div>
    </>
  );
}

interface ConferenceProps {
  id: string;
  label: string;
  teams: TeamStanding[];
  isGrouped: boolean;
}

function Conference({ id, label, teams, isGrouped }: ConferenceProps) {
  const rows = teams.map((team, index) => ({
    rank: team.rank,
    row: <StandingRow key={team.id} team={team} lazy={index >= 8} />,
  }));
  return (
    <section className="conference" aria-labelledby={id}>
      <h2 id={id}>{label}</h2>
      {teams.length === 0 && <p>No match</p>}
      {teams.length > 0 && !isGrouped && <ol aria-labelledby={id}>{rows.map(({ row }) => row)}</ol>}
      {isGrouped &&
        GROUPS.map(({ key, label, from, to }) => {
          // By the place in the row, so all teams that share 10th are in the play-in.
          const members = rows.filter(({ rank }) => rank >= from && rank <= to);
          if (members.length === 0) return null;
          return (
            <Fragment key={key}>
              <h3 id={`${id}-${key}`}>{label}</h3>
              <ol aria-labelledby={`${id} ${id}-${key}`}>{members.map(({ row }) => row)}</ol>
            </Fragment>
          );
        })}
    </section>
  );
}

function StandingRow({ team, lazy }: { team: TeamStanding; lazy: boolean }) {
  return (
    <li value={team.rank}>
      <Link to={teamPath(team)}>
        <span className="standing-place">
          <span className="visually-hidden">Place</span> {team.rank}
        </span>{' '}
        <TeamLogo team={team} lazy={lazy} />
        <span className="team-code" aria-hidden="true">
          {team.abbreviation}
        </span>
        <span className="standing-name">{team.name}</span>{' '}
        <span className="standing-record">
          <span className="visually-hidden">Record</span> {team.wins}-{team.losses}
        </span>
      </Link>
    </li>
  );
}

function PlainList({ teams }: { teams: TeamSummary[] }) {
  return (
    <ul className="team-list">
      {teams.map((team, index) => (
        <li key={team.id}>
          <Link to={teamPath(team)}>
            <TeamLogo team={team} lazy={index >= 10} />
            <span className="team-code" aria-hidden="true">
              {team.abbreviation}
            </span>
            <span>{team.name}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
