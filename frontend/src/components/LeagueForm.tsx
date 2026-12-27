import { useRef, useState, type FormEvent } from 'react';
import { ApiError, describeError, ValidationError } from '../api/errors';
import type { League } from '../api/types';
import { MOST_LEAGUES, MOST_PEOPLE } from '../lib/leagueLimits';
import { Field } from './Field';

interface Props {
  label: string;
  /** The name of the field in the request, and so in the server's answer about it. */
  name: 'name' | 'invite_code';
  hint: string;
  button: string;
  busy: string;
  check: (value: string) => string | undefined;
  send: (value: string) => Promise<League>;
  initial?: string;
  onDone: (league: League) => void;
  /** Said after saving, for a form that stays on the page. */
  done?: string;
  onSending?: (isSending: boolean) => void;
  /** True when the page itself deals with this error. */
  onProblem?: (error: unknown) => boolean;
}

/** One box and a button: creates, joins or renames a league. */
export function LeagueForm(props: Props) {
  const { label, name, hint, button, busy, check, send, initial = '', done } = props;
  const [value, setValue] = useState(initial);
  const [isDone, setIsDone] = useState(false);
  const [wrong, setWrong] = useState<string>();
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  function showWrong(message: string) {
    setWrong(message);
    inputRef.current?.focus();
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setProblem(null);
    setWrong(undefined);
    setIsDone(false);
    const text = value.trim();
    const found = check(text);
    if (found) {
      showWrong(found);
      return;
    }
    setSaving(true);
    props.onSending?.(true);
    try {
      const league = await send(text);
      props.onDone(league);
      setValue(league.name);
      setIsDone(true);
    } catch (error) {
      if (props.onProblem?.(error)) return;
      const message = wrongValue(error, name);
      if (message) showWrong(message);
      else setProblem(explain(error));
    } finally {
      setSaving(false);
      props.onSending?.(false);
    }
  }

  return (
    <form className="league-form" noValidate onSubmit={(event) => void handleSubmit(event)}>
      {problem && (
        <p className="form-problem" role="alert">
          {problem}
        </p>
      )}
      <Field
        label={label}
        name={name}
        hint={hint}
        error={wrong}
        inputRef={inputRef}
        value={value}
        onChange={(text) => {
          setValue(text);
          setIsDone(false);
        }}
        autoComplete="off"
      />
      {/* Not `disabled`, which would lose the keyboard's place. handleSubmit stops a second send. */}
      <button type="submit" className="button" aria-disabled={saving}>
        {saving ? busy : button}
      </button>
      {/* Always here: screen readers announce only what changes inside it. */}
      {done && <p role="status">{isDone && done}</p>}
    </form>
  );
}

function wrongValue(error: unknown, name: Props['name']): string | undefined {
  if (error instanceof ValidationError) return error.fields[name];
  if (error instanceof ApiError && error.status === 404) {
    return 'No league has this code. Check it with your friend.';
  }
  return undefined;
}

function explain(error: unknown): string {
  if (error instanceof ApiError && error.code === 'league_full') {
    return `This league is full. A league has room for ${MOST_PEOPLE} people.`;
  }
  if (error instanceof ApiError && error.code === 'too_many_leagues') {
    return `You are in ${MOST_LEAGUES} leagues already, and that's the most one person can have.`;
  }
  return describeError(error);
}
