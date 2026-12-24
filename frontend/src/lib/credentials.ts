// The same rules as requestBodies.Credentials and requestBodies.Registration in openapi.yaml.
import type { Credentials, Registration } from '../api/types';

export type CredentialErrors = Partial<Record<keyof Registration, string>>;

export function validateLogin({ email, password }: Credentials): CredentialErrors {
  const errors: CredentialErrors = {};
  if (email === '') errors.email = 'Enter your email address.';
  else if (lengthOf(email) > 254) errors.email = 'Use at most 254 characters.';
  else if (!/^[^@\s]+@[^@\s.]+(\.[^@\s.]+)+$/.test(email)) {
    errors.email = 'Enter a full email address, like name@example.com.';
  }
  const length = lengthOf(password);
  if (length === 0) errors.password = 'Enter a password.';
  else if (length < 8) errors.password = 'Use at least 8 characters.';
  else if (length > 128) errors.password = 'Use at most 128 characters.';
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

/** Counts characters the way the server does, so an emoji is one. */
function lengthOf(text: string): number {
  return [...text].length;
}
