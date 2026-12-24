import { formatChances } from './game';

it.each([
  [0.51, '51%', '49%'],
  [0.97, '97%', '3%'],
  [0.5, '50%', '50%'],
  [0.4, '40%', '60%'],
  [0.574, '57%', '43%'],
  // Rounding must not hide the favourite, the upset line or the last bit of doubt.
  [0.503, '50.3%', '49.7%'],
  [0.497, '49.7%', '50.3%'],
  [0.396, '39.6%', '60.4%'],
  [0.604, '60.4%', '39.6%'],
  [0.9996, '99.96%', '0.04%'],
])('shows %f as %s and %s', (chance, home, away) => {
  expect(formatChances(chance)).toEqual({ home, away });
});
