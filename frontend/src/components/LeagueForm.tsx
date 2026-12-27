import { useId, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { ApiError, describeError, ValidationError } from '../api/errors';
import type { League } from '../api/types';
import { leaguePath } from '../lib/wayBack';
import { Field } from './Field';

interface Props {
  title: string;
  label: string;
  /** The name of the field in the request, and so in the server's answer about it. */
  name: 'name' | 'invite_code';
  hint: string;
  button: string;
  busy: string;
  check: (value: string) => string | undefined;
  send: (value: string) => Promise<League>;
}

/** Creates or joins a league, and opens it. */
export function LeagueForm({ title, label, name, hint, button, busy, check, send }: Props) {
  const [value, setValue] = useState('');
  const [wrong, setWrong] = useState<string>();
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const id = useId();

  function showWrong(message: string) {
    setWrong(message);
    inputRef.current?.focus();
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setProblem(null);
    setWrong(undefined);
    const text = value.trim();
    const found = check(text);
    if (found) {
      showWrong(found);
      return;
    }
    setSaving(true);
    try {
      const league = await send(text);
      void navigate(leaguePath(league.id));
    } catch (error) {
      const message = wrongValue(error, name);
      if (message) showWrong(message);
      else setProblem(explain(error));
      setSaving(false);
    }
  }

  return (
    <section className="board" aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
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
          onChange={setValue}
          autoComplete="off"
        />
        {/* Not `disabled`, which would lose the keyboard's place. handleSubmit stops a second send. */}
        <button type="submit" className="button" aria-disabled={saving}>
          {saving ? busy : button}
        </button>
      </form>
    </section>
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
    return 'This league is full. A league has room for 50 people.';
  }
  if (error instanceof ApiError && error.code === 'too_many_leagues') {
    return "You are in 20 leagues already, and that's the most one person can have.";
  }
  return describeError(error);
}
