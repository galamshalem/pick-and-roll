import { badgeLetters } from './leagueBadge';

it.each([
  ['Friday night hoops', 'FN'],
  ['hoops', 'H'],
  ['  the   (Office) league', 'TO'],
  ['🏀 Dunk club', 'DC'],
  ['Team 7', 'T7'],
  ['חברים של כדורסל', 'חש'],
  ['élan éclair', 'ÉÉ'],
  // Two code points, one letter.
  ['e\u0301lan', 'E\u0301'],
  ['ßen', 'ß'],
  // Nothing but symbols: the first one, whole.
  ['👨‍👩‍👧‍👦🏀', '👨‍👩‍👧‍👦'],
  ['🇮🇱 🏆', '🇮🇱'],
  ['!!! ???', '!'],
])('%s has the letters %s', (name, letters) => {
  expect(badgeLetters(name)).toBe(letters);
});
