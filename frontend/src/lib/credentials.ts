// The same rules as the request bodies of /auth in openapi.yaml.
import type { Credentials, PasswordChange, Registration } from '../api/types';

export type CredentialErrors = Partial<Record<keyof Registration, string>>;
export type PasswordChangeErrors = Partial<Record<keyof PasswordChange, string>>;

export function validateLogin({ email, password }: Credentials): CredentialErrors {
  const errors: CredentialErrors = {};
  if (email === '') errors.email = 'Enter your email address.';
  else if (lengthOf(email) > 254) errors.email = 'Use at most 254 characters.';
  else if (!/^[^@\s]+@[^@\s.]+(\.[^@\s.]+)+$/.test(email)) {
    errors.email = 'Enter a full email address, like name@example.com.';
  }
  const problem = passwordProblem(password);
  if (problem) errors.password = problem;
  return errors;
}

export function validateRegistration({ username, ...login }: Registration): CredentialErrors {
  const errors = validateLogin(login);
  if (username === '') errors.username = 'Enter a username.';
  else if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) {
    errors.username = 'Use 3 to 20 letters, numbers or underscores.';
  }
  return errors;
}

export function validatePasswordChange(change: PasswordChange): PasswordChangeErrors {
  const errors: PasswordChangeErrors = {};
  const length = lengthOf(change.current_password);
  if (length === 0) errors.current_password = 'Enter your current password.';
  else if (length > 128) errors.current_password = 'Use at most 128 characters.';
  const problem = passwordProblem(change.new_password);
  if (problem) errors.new_password = problem;
  return errors;
}

function passwordProblem(password: string): string | undefined {
  const length = lengthOf(password);
  if (length === 0) return 'Enter a password.';
  if (length < 8) return 'Use at least 8 characters.';
  if (length > 128) return 'Use at most 128 characters.';
  return undefined;
}

/** Counts characters the way the server does, so an emoji is one. */
export function lengthOf(text: string): number {
  return [...text].length;
}
