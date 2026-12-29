import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Link } from 'react-router';
import { listTeams } from '../api/client';
import { describeError } from '../api/errors';
import { bestFirst, findTeams, isSearch, NO_TEAM } from '../lib/teamSearch';
import { useLoad } from '../lib/useLoad';
import { schedulePath } from '../lib/wayBack';
import { TeamLogo } from './RoundImage';

/** More would cover the whole phone. */
const MOST_TEAMS = 6;

const linksIn = (list: HTMLElement | null) => [...(list?.querySelectorAll('a') ?? [])];

/** Enter opens the only match, and leaves the choice between several. */
function choose(list: HTMLElement | null) {
  const [first, ...others] = linksIn(list);
  if (others.length === 0) first?.click();
  else first?.focus();
}

/** Finds a team by name, and leads to its schedule. The matches lie over the page while one is here. */
export function TeamSearch() {
  const [query, setQuery] = useState('');
  const isSearching = isSearch(query);
  const [isActive, setIsActive] = useState(false);
  const isOpen = isActive && isSearching;
  // Only for somebody who starts to look for a team.
  const [wantsTeams, setWantsTeams] = useState(false);
  const { data: teams, error, refresh } = useLoad(listTeams, wantsTeams);
  const found = teams && isSearching ? findTeams<(typeof teams)[number]>(teams, query) : [];
  const shown = bestFirst(found, query).slice(0, MOST_TEAMS);

  const searchRef = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const id = useId();
  // Asked for before the teams were here.
  const enterWaits = useRef(false);
  const retried = useRef(false);

  useEffect(() => {
    if (!teams) return;
    // "Try again" is gone now, and the focus with it. Somebody who went elsewhere stays there.
    if (retried.current && document.activeElement === document.body) inputRef.current?.focus();
    if (enterWaits.current && document.activeElement === inputRef.current) choose(listRef.current);
    retried.current = false;
    enterWaits.current = false;
  }, [teams]);

  // Tapping beside the box doesn't take its focus away on an iPhone.
  useEffect(() => {
    if (!isOpen) return;
    const closeOutside = ({ target }: PointerEvent) => {
      if (!searchRef.current?.contains(target as Node)) setIsActive(false);
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [isOpen]);

  /** The arrow keys go from the box into the list and back. Tab does too. Escape closes the list. */
  function handleKeys(event: KeyboardEvent) {
    if (event.key === 'Escape' && isOpen) {
      // Or the browser would empty the box.
      event.preventDefault();
      enterWaits.current = false;
      inputRef.current?.focus();
      setIsActive(false);
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    if (!isOpen) {
      setIsActive(true);
      return;
    }
    const stops = [inputRef.current, ...linksIn(listRef.current)];
    const at = stops.findIndex((one) => one === document.activeElement);
    const next = stops[at + (event.key === 'ArrowDown' ? 1 : -1)];
    if (at === -1 || !next) return;
    event.preventDefault();
    next.focus();
  }

  return (
    <search
      ref={searchRef}
      className="schedule-search"
      onKeyDown={handleKeys}
      onBlur={({ currentTarget, relatedTarget }) => {
        if (!currentTarget.contains(relatedTarget)) setIsActive(false);
      }}
    >
      <form
        className="team-search"
        onSubmit={(event) => {
          event.preventDefault();
          if (!isOpen) setIsActive(true);
          else if (teams) choose(listRef.current);
          else enterWaits.current = true;
        }}
      >
        <label htmlFor={id}>Find a team's games</label>
        <input
          ref={inputRef}
          id={id}
          type="search"
          autoComplete="off"
          enterKeyHint="search"
          value={query}
          onFocus={() => setIsActive(true)}
          onClick={() => setIsActive(true)}
          onChange={({ target }) => {
            enterWaits.current = false;
            setWantsTeams(true);
            setIsActive(true);
            setQuery(target.value);
          }}
        />
      </form>
      <div
        className={isOpen ? 'search-panel search-panel-open' : 'search-panel'}
        // Keeps the focus in the box: Safari gives none to a pressed link, so the panel would close first.
        onMouseDown={(event) => event.preventDefault()}
      >
        {/* Always here: screen readers announce only what changes inside it. */}
        <p className="search-status" role="status">
          {isOpen && describe()}
        </p>
        {isOpen && !teams && error !== null && (
          <button
            type="button"
            className="button"
            onClick={() => {
              retried.current = true;
              void refresh();
            }}
          >
            Try again
          </button>
        )}
        {isOpen && shown.length > 0 && (
          <ul ref={listRef} className="team-list schedule-teams" aria-label="Teams">
            {shown.map((team) => (
              <li key={team.id}>
                <Link to={schedulePath(team.id)}>
                  <TeamLogo team={team} lazy={false} />
                  <span>{team.name}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </search>
  );

  function describe(): string {
    if (!teams) return error === null ? 'Loading teams…' : describeError(error);
    if (teams.length === 0) return 'No teams have loaded yet.';
    if (found.length === 0) return NO_TEAM;
    if (found.length > MOST_TEAMS) {
      return `${MOST_TEAMS} of ${found.length} teams. Keep typing to see fewer.`;
    }
    return found.length === 1 ? '1 team' : `${found.length} teams`;
  }
}
