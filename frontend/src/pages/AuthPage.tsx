import { useId, useRef, useState, type FormEvent, type Ref } from 'react';
import { Link, useLocation } from 'react-router';
import { describeError, ValidationError } from '../api/errors';
import { useAuth } from '../auth/useAuth';
import { Court } from '../components/Court';
import { Logo } from '../components/Logo';
import { validateCredentials, type CredentialErrors } from '../lib/credentials';

const TEXT = {
  login: {
    title: 'Log in',
    busy: 'Logging in…',
    other: 'New here?',
    otherLink: 'Create an account',
    otherPath: '/register',
  },
  register: {
    title: 'Create your account',
    busy: 'Creating your account…',
    other: 'Already have an account?',
    otherLink: 'Log in',
    otherPath: '/login',
  },
};

export function AuthPage({ mode }: { mode: 'login' | 'register' }) {
  const auth = useAuth();
  const location = useLocation();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState<CredentialErrors>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const text = TEXT[mode];

  function showErrors(found: CredentialErrors) {
    setErrors(found);
    (found.username ? usernameRef : passwordRef).current?.focus();
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setProblem(null);
    const credentials = { username, password };
    const found = validateCredentials(credentials);
    if (found.username || found.password) {
      showErrors(found);
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      await auth[mode](credentials);
      // The PublicOnly guard now moves on to the page the user came for.
    } catch (error) {
      setSaving(false);
      if (error instanceof ValidationError && (error.fields.username || error.fields.password)) {
        showErrors(error.fields);
      } else {
        setProblem(describeError(error));
      }
    }
  }

  return (
    <Court>
      <main className="auth">
        <title>{`${text.title} | Pick & Roll`}</title>
        <div className="auth-intro">
          <Logo tile />
          <p className="auth-line">Call tonight's winners before the bot does.</p>
          <p>
            Lock in a pick for each game, then see what the Sixth Man chose. Points only: no money
            and no odds.
          </p>
        </div>
        <form className="auth-form" noValidate onSubmit={(event) => void handleSubmit(event)}>
          <h1>{text.title}</h1>
          {auth.expired && !problem && (
            <p className="form-note" role="status">
              Your session has ended. Log in again to carry on.
            </p>
          )}
          {problem && (
            <p className="form-problem" role="alert">
              {problem}
            </p>
          )}
          <Field
            label="Username"
            hint={mode === 'register' ? '3 to 20 letters, numbers or underscores.' : undefined}
            error={errors.username}
            inputRef={usernameRef}
            value={username}
            onChange={setUsername}
            autoComplete="username"
          />
          <Field
            label="Password"
            hint={mode === 'register' ? 'At least 8 characters.' : undefined}
            error={errors.password}
            inputRef={passwordRef}
            value={password}
            onChange={setPassword}
            type={showPassword ? 'text' : 'password'}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
          />
          <label className="check">
            <input
              type="checkbox"
              checked={showPassword}
              onChange={(event) => setShowPassword(event.target.checked)}
            />
            Show password
          </label>
          <button type="submit" className="button button-lock" disabled={saving}>
            {saving ? text.busy : mode === 'login' ? 'Log in' : 'Create account'}
          </button>
          <p>
            {text.other}{' '}
            <Link to={text.otherPath} state={location.state}>
              {text.otherLink}
            </Link>
          </p>
        </form>
      </main>
    </Court>
  );
}

interface FieldProps {
  label: string;
  hint?: string;
  error?: string;
  inputRef: Ref<HTMLInputElement>;
  value: string;
  onChange: (value: string) => void;
  type?: 'text' | 'password';
  autoComplete: string;
}

function Field({ label, hint, error, inputRef, value, onChange, type, autoComplete }: FieldProps) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        ref={inputRef}
        type={type ?? 'text'}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        autoComplete={autoComplete}
        autoCapitalize="none"
        spellCheck={false}
        aria-invalid={error !== undefined}
        aria-describedby={error || hint ? `${id}-help` : undefined}
      />
      {(error || hint) && (
        <p id={`${id}-help`} className={error ? 'field-error' : 'field-hint'}>
          {error ?? hint}
        </p>
      )}
    </div>
  );
}
