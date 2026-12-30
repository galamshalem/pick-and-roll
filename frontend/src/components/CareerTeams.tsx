import { Link } from 'react-router';
import { listTeams } from '../api/client';
import type { Career, PlayerPage } from '../api/types';
import { formatPeriods } from '../lib/career';
import { useLoad } from '../lib/useLoad';
import { useLinkFromPlayer } from '../lib/wayBack';
import { CareerTeamLogo } from './RoundImage';

type CareerTeam = Career['teams'][number];

/** Only a name that no team has today comes without a logo. */
const isFormer = ({ team_id, logo_url }: CareerTeam) => Boolean(team_id) && logo_url === null;

/** The teams of a career. Each leads to the page of the team today. */
export function CareerTeams({ player, teams }: { player: PlayerPage; teams: CareerTeam[] }) {
  // Only for "now Oklahoma City Thunder". Without an answer the links work all the same.
  const { data: today } = useLoad(listTeams, teams.some(isFormer));
  const link = useLinkFromPlayer(player);
  return (
    <section className="board" aria-labelledby="career-teams">
      <h2 id="career-teams">Teams</h2>
      {teams.length === 0 ? (
        <p className="quiet">No NBA games for a team yet.</p>
      ) : (
        <ul className="career-teams">
          {teams.map((team, index) => {
            const nameNow = isFormer(team) && today?.find(({ id }) => id === team.team_id)?.name;
            const row = (
              <>
                <CareerTeamLogo team={team} />
                <span>
                  <b>{team.name}</b>
                  {nameNow && (
                    <>
                      {' '}
                      <span className="team-now">now {nameNow}</span>
                    </>
                  )}
                  {team.periods.length > 0 && (
                    <>
                      {' '}
                      <span className="years">{formatPeriods(team.periods)}</span>
                    </>
                  )}
                </span>
              </>
            );
            return (
              <li key={team.name}>
                {team.team_id ? (
                  // Two names may belong to one team, so the place has a number.
                  <Link className="career-team" {...link(`career-team-${index}`, team.team_id)}>
                    {row}
                    <svg className="career-team-arrow" viewBox="0 0 20 20" aria-hidden="true">
                      <path d="M7 3.5l6.5 6.5L7 16.5" />
                    </svg>
                  </Link>
                ) : (
                  <span className="career-team">{row}</span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
