import { useRef, useState, type FormEvent } from 'react';
import { changePassword } from '../api/client';
import { ApiError, describeError, ValidationError } from '../api/errors';
import { validatePasswordChange, type PasswordChangeErrors } from '../lib/credentials';
import { Field } from './Field';

/** `email` tells password managers which account the new password is for. */
export function PasswordForm({ email }: { email: string | null }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [show, setShow] = useState(false);
  const [errors, setErrors] = useState<PasswordChangeErrors>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [changed, setChanged] = useState(false);
  const currentRef = useRef<HTMLInputElement>(null);
  const nextRef = useRef<HTMLInputElement>(null);
  const type = show ? 'text' : 'password';

  function showErrors(found: PasswordChangeErrors) {
    setErrors(found);
    (found.current_password ? currentRef : nextRef).current?.focus();
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setProblem(null);
    setChanged(false);
    const change = { current_password: current, new_password: next };
    const found = validatePasswordChange(change);
    if (hasFieldError(found)) {
      showErrors(found);
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      await changePassword(change);
      setCurrent('');
      setNext('');
      setShow(false);
      setChanged(true);
    } catch (error) {
      const fields = fieldErrors(error);
      if (hasFieldError(fields)) showErrors(fields);
      else setProblem(describeError(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="password-form" noValidate onSubmit={(event) => void handleSubmit(event)}>
      {problem && (
        <p className="form-problem" role="alert">
          {problem}
        </p>
      )}
      {email !== null && (
        <input type="text" name="email" autoComplete="username" value={email} readOnly hidden />
      )}
      <Field
        label="Current password"
        name="current_password"
        error={errors.current_password}
        inputRef={currentRef}
        value={current}
        onChange={setCurrent}
        type={type}
        autoComplete="current-password"
      />
      <Field
        label="New password"
        name="new_password"
        hint="At least 8 characters."
        error={errors.new_password}
        inputRef={nextRef}
        value={next}
        onChange={setNext}
        type={type}
        autoComplete="new-password"
      />
      <label className="check">
        <input type="checkbox" checked={show} onChange={({ target }) => setShow(target.checked)} />
        Show passwords
      </label>
      {/* Not `disabled`, which would lose the keyboard's place. handleSubmit stops a second send. */}
      <button type="submit" className="button button-lock" aria-disabled={saving}>
        {saving ? 'Changing your password…' : 'Change password'}
      </button>
      {/* Always here: screen readers announce only what changes inside it. */}
      <div role="status">
        {changed && <p className="form-note">Password changed. Other browsers were logged out.</p>}
      </div>
    </form>
  );
}

function hasFieldError(found: PasswordChangeErrors) {
  return Boolean(found.current_password || found.new_password);
}

function fieldErrors(error: unknown): PasswordChangeErrors {
  if (error instanceof ValidationError) return error.fields;
  if (error instanceof ApiError && error.code === 'wrong_password') {
    return { current_password: error.message };
  }
  return {};
}
