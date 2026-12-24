import { Link } from 'react-router';
import { getBotReport } from '../api/client';
import { ApiError } from '../api/errors';
import type { BotReport } from '../api/types';
import { CourtLines } from '../components/CourtLines';
import { ErrorNotice } from '../components/ErrorNotice';
import { Loading } from '../components/Loading';
import { WayBack } from '../components/WayBack';
import { describeAccuracy, describeBrier, formatCount, listSeasons } from '../lib/botReport';
import { useLoad } from '../lib/useLoad';

export function BotPage() {
  const { data: report, error, refresh } = useLoad(getBotReport);
  const notMeasured =
    report?.games === 0 || (!report && error instanceof ApiError && error.status === 404);

  return (
    <>
      <title>The Sixth Man | Pick & Roll</title>
      <div className="hero hero-team">
        <CourtLines />
        <WayBack to="/" label="Tonight" />
        <h1>The Sixth Man</h1>
        <p className="hero-date">The bot you play against.</p>
      </div>

      {!report && !error && <Loading label="Loading the results" />}
      {notMeasured && (
        <div className="notice">
          <h2>Not measured yet</h2>
          <p>
            We haven't tested the Sixth Man on a full season, so we can't say how good it is. The
            result will be here, whatever it is.
          </p>
        </div>
      )}
      {!report && error !== null && !notMeasured && (
        <ErrorNotice error={error} onRetry={() => void refresh()} />
      )}

      <div className="bot-page">
        {report && !notMeasured && (
          <>
            <AccuracyResult report={report} />
            <BrierResult report={report} />
          </>
        )}
        <HowItPicks />
      </div>
    </>
  );
}

function AccuracyResult({ report }: { report: BotReport }) {
  const { headline, correct, rules, percents } = describeAccuracy(report);
  const bars = [
    { name: 'The Sixth Man', correct },
    ...rules.map((rule) => ({ name: rule.name, correct: rule.correct })),
  ];
  return (
    <section className="board" aria-labelledby="accuracy-title">
      <h2 id="accuracy-title">{headline}</h2>
      <p>
        It picked the winner in {formatCount(correct)} of {formatCount(report.games)} games in the{' '}
        {report.season} season.
      </p>
      <ul className="bars" aria-label="Correct picks">
        {bars.map((bar, index) => (
          <li key={bar.name} className={index === 0 ? 'bar-bot' : undefined}>
            <span>{bar.name}</span>
            <b>{percents[index]}</b>
            <span className="bar" aria-hidden="true">
              <span style={{ width: `${(100 * bar.correct) / report.games}%` }} />
            </span>
          </li>
        ))}
      </ul>
      <p className="bars-scale" aria-hidden="true">
        <span>0%</span>
        <span>50%</span>
        <span>100%</span>
      </p>
      <ul className="gaps" aria-label="Compared with the simple rules">
        {rules.map(({ name, sentence }) => (
          <li key={name}>{sentence}</li>
        ))}
      </ul>
      <p className="small-print">
        {report.tuned_on.length > 0 &&
          `The bot's settings were chosen on ${listSeasons(report.tuned_on)}, not on the tested season. `}
        When two teams had the same record, the second rule took the home team.
      </p>
    </section>
  );
}

function BrierResult({ report }: { report: BotReport }) {
  const { bot, baseline, sentence } = describeBrier(report);
  return (
    <section className="board" aria-labelledby="brier-title">
      <h2 id="brier-title">Could you trust its chances?</h2>
      <p>
        The Brier score measures how far each chance was from what happened: being wrong at 90%
        costs much more than being wrong at 55%. Lower is better: 0 is perfect, and always saying
        50% scores 0.25.
      </p>
      <dl className="scores">
        <div>
          <dt>The Sixth Man</dt>
          <dd>{bot}</dd>
        </div>
        <div>
          <dt>Giving every home team the same chance, its win rate in earlier seasons</dt>
          <dd>{baseline}</dd>
        </div>
      </dl>
      <p>{sentence}</p>
    </section>
  );
}

function HowItPicks() {
  return (
    <section className="board" aria-labelledby="how-title">
      <h2 id="how-title">How it picks</h2>
      <ul className="how">
        <li>
          <b>Team ratings.</b> A win moves a team's rating up and a loss moves it down. Bigger wins
          move it more, and so does beating a strong team. Between seasons, ratings move partly back
          to average.
        </li>
        <li>
          <b>Home court.</b> The home team gets a bonus, except on a neutral court.
        </li>
        <li>
          <b>Back-to-back games.</b> A team that also played the day before is rated lower for that
          game.
        </li>
      </ul>
      <p>
        <b>It doesn't know about injuries.</b> Check the <Link to="/teams">team pages</Link> before
        you lock in: that's your edge.
      </p>
    </section>
  );
}
