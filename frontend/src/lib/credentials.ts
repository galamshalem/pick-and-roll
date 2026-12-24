// The same rules as requestBodies.Credentials in openapi.yaml.
import type { Credentials } from '../api/types';

export type CredentialErrors = Partial<Record<keyof Credentials, string>>;

export function validateCredentials({ username, password }: Credentials): CredentialErrors {
  const errors: CredentialErrors = {};
  if (username === '') errors.username = 'Enter a username.';
  else if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) {
    errors.username = 'Use 3 to 20 letters, numbers or underscores.';
  }
  // Count characters the way the server does, so an emoji is one.
  const length = [...password].length;
  if (length === 0) errors.password = 'Enter a password.';
  else if (length < 8) errors.password = 'Use at least 8 characters.';
  else if (length > 128) errors.password = 'Use at most 128 characters.';
  return errors;
}
