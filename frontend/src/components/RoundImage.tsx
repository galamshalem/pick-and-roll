import { useState } from 'react';
import type { Career, Player, TeamSummary } from '../api/types';

interface Props {
  kind: 'logo' | 'photo';
  url: string;
  fallback: string;
  width: number;
  height: number;
  /** False for images on the first screen. */
  lazy: boolean;
}

/** An image in a circle. It is decoration: the name is always written beside it. */
function RoundImage({ kind, url, fallback, width, height, lazy }: Props) {
  // Remembers the address that failed, so a new one is tried again.
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  return (
    <span className={`round round-${kind}`} aria-hidden="true">
      {url === '' || url === failedUrl ? (
        <span className="round-fallback">{fallback}</span>
      ) : (
        <img
          key={url}
          src={url}
          alt=""
          width={width}
          height={height}
          loading={lazy ? 'lazy' : 'eager'}
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailedUrl(url)}
        />
      )}
    </span>
  );
}

export function TeamLogo({ team, lazy = true }: { team: TeamSummary; lazy?: boolean }) {
  return (
    <RoundImage
      kind="logo"
      url={team.logo_url}
      fallback={team.abbreviation}
      width={96}
      height={96}
      lazy={lazy}
    />
  );
}

/** A team of a player's past. Initials for one that isn't in the league today. */
export function CareerTeamLogo({ team }: { team: Career['teams'][number] }) {
  return (
    <RoundImage
      kind="logo"
      url={team.logo_url ?? ''}
      fallback={initials(team.name)}
      width={96}
      height={96}
      lazy
    />
  );
}

export function PlayerPhoto({
  player,
  lazy = true,
}: {
  player: Pick<Player, 'name' | 'photo_url'>;
  lazy?: boolean;
}) {
  return (
    <RoundImage
      kind="photo"
      url={player.photo_url}
      fallback={initials(player.name)}
      width={96}
      height={70}
      lazy={lazy}
    />
  );
}

/** The first and the last word: "Karl-Anthony Towns" is KT. */
function initials(name: string): string {
  const words = name.split(/\s+/).filter(Boolean);
  const first = words[0]?.[0] ?? '';
  const last = words.length > 1 ? (words.at(-1)?.[0] ?? '') : '';
  return (first + last).toUpperCase();
}
