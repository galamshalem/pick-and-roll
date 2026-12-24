import { validateLogin, validateRegistration } from './credentials';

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
