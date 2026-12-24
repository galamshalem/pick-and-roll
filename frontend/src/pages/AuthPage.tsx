import { useId, useRef, useState, type FormEvent, type InputHTMLAttributes, type Ref } from 'react';
import { Link, useLocation } from 'react-router';
import { ApiError, describeError, ValidationError } from '../api/errors';
import { useAuth } from '../auth/useAuth';
import { Court } from '../components/Court';
import { Logo } from '../components/Logo';
import { validateLogin, validateRegistration, type CredentialErrors } from '../lib/credentials';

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

type Mode = keyof typeof TEXT;
type FieldName = keyof CredentialErrors;

const FIELDS: Record<Mode, FieldName[]> = {
  login: ['email', 'password'],
  register: ['email', 'username', 'password'],
};

export function AuthPage({ mode }: { mode: Mode }) {
  // Kept here so that switching between the two forms keeps them. The password is not.
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');

  return (
    <Court>
      <main className={`auth auth-${mode}`}>
        <title>{`${TEXT[mode].title} | Pick & Roll`}</title>
        <div className="auth-intro">
          <Logo tile />
          <p className="auth-line">Call tonight's winners before the bot does.</p>
          <p>
            Lock in a pick for each game, then see what the Sixth Man chose. Points only: no money
            and no odds.
          </p>
        </div>
        <AuthForm
          key={mode}
          mode={mode}
          email={email}
          onEmail={setEmail}
          username={username}
          onUsername={setUsername}
        />
      </main>
    </Court>
  );
}

interface AuthFormProps {
  mode: Mode;
  email: string;
  onEmail: (email: string) => void;
  username: string;
  onUsername: (username: string) => void;
}

function AuthForm({ mode, email, onEmail, username, onUsername }: AuthFormProps) {
  const auth = useAuth();
  const location = useLocation();
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState<CredentialErrors>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);
  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const text = TEXT[mode];

  function showErrors(found: CredentialErrors) {
    setErrors(found);
    const refs = { email: emailRef, username: usernameRef, password: passwordRef };
    const first = FIELDS[mode].find((name) => found[name]);
    if (first) refs[first].current?.focus();
  }

  function hasFieldError(found: CredentialErrors) {
    return FIELDS[mode].some((name) => found[name]);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setProblem(null);
    const login = { email: email.trim(), password };
    const registration = { ...login, username };
    const found = mode === 'login' ? validateLogin(login) : validateRegistration(registration);
    if (hasFieldError(found)) {
      showErrors(found);
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      await (mode === 'login' ? auth.login(login) : auth.register(registration));
      // The PublicOnly guard now moves on to the page the user came for.
    } catch (error) {
      setSaving(false);
      const fields = fieldErrors(error);
      if (hasFieldError(fields)) {
        showErrors(fields);
      } else {
        setProblem(describeError(error));
      }
    }
  }

  return (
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
      {mode === 'register' && (
        <p>
          Your email is only for logging in: other players never see it. The app sends no email, so
          a forgotten password can't be reset.
        </p>
      )}
      <Field
        label="Email"
        name="email"
        error={errors.email}
        inputRef={emailRef}
        value={email}
        onChange={onEmail}
        type="email"
        inputMode="email"
        // The email is the login name, so password managers must save this one.
        autoComplete="username"
      />
      {mode === 'register' && (
        <Field
          label="Username"
          name="username"
          hint="Your friends will see it. 3 to 20 letters, numbers or underscores."
          error={errors.username}
          inputRef={usernameRef}
          value={username}
          onChange={onUsername}
          // Not "username": a password manager would save it as the name to log in with.
          autoComplete="nickname"
        />
      )}
      <Field
        label="Password"
        name="password"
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
  );
}

/** What the server said about single fields. */
function fieldErrors(error: unknown): CredentialErrors {
  if (error instanceof ValidationError) return error.fields;
  if (error instanceof ApiError && error.code === 'email_taken') return { email: error.message };
  if (error instanceof ApiError && error.code === 'username_taken') {
    return { username: error.message };
  }
  return {};
}

interface FieldProps {
  label: string;
  hint?: string;
  error?: string;
  inputRef: Ref<HTMLInputElement>;
  value: string;
  onChange: (value: string) => void;
  name: FieldName;
  type?: 'text' | 'email' | 'password';
  inputMode?: InputHTMLAttributes<HTMLInputElement>['inputMode'];
  autoComplete: string;
}

function Field({ label, hint, error, inputRef, onChange, ...input }: FieldProps) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        ref={inputRef}
        type="text"
        {...input}
        onChange={(event) => onChange(event.target.value)}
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
