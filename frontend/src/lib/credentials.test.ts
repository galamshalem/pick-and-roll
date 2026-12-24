import { validateLogin, validatePasswordChange, validateRegistration } from './credentials';

const password = 'long-enough';
const FULL_ADDRESS = 'Enter a full email address, like name@example.com.';

it.each(['ann@example.com', 'Ann.B+nba@mail.example.co.il', `${'a'.repeat(242)}@example.com`])(
  'accepts %s',
  (email) => expect(validateLogin({ email, password })).toEqual({}),
);

it.each([
  ['', 'Enter your email address.'],
  ['ann', FULL_ADDRESS],
  ['ann@example', FULL_ADDRESS],
  ['ann@example.', FULL_ADDRESS],
  ['ann@example..com', FULL_ADDRESS],
  ['ann@@example.com', FULL_ADDRESS],
  ['an n@example.com', FULL_ADDRESS],
  [`${'a'.repeat(243)}@example.com`, 'Use at most 254 characters.'],
])('explains what is wrong with the address "%s"', (email, message) => {
  expect(validateLogin({ email, password })).toEqual({ email: message });
});

it('checks the username only when registering', () => {
  expect(validateRegistration({ email: 'ann@example.com', username: 'a b', password })).toEqual({
    username: 'Use 3 to 20 letters, numbers or underscores.',
  });
});

it('holds only the new password to the rules for new ones', () => {
  expect(validatePasswordChange({ current_password: 'x', new_password: password })).toEqual({});
  expect(validatePasswordChange({ current_password: '', new_password: 'short' })).toEqual({
    current_password: 'Enter your current password.',
    new_password: 'Use at least 8 characters.',
  });
  const long = 'x'.repeat(129);
  expect(validatePasswordChange({ current_password: long, new_password: long })).toEqual({
    current_password: 'Use at most 128 characters.',
    new_password: 'Use at most 128 characters.',
  });
});
