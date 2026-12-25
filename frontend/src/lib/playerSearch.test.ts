import { findPlayers, searchWords } from './playerSearch';

const search = (query: string, ...names: string[]) =>
  findPlayers(
    names.map((name) => ({ name })),
    searchWords(query),
  ).map(({ name }) => name);

it('puts names with a part that starts that way first, and keeps the order otherwise', () => {
  expect(search('an', 'Bryan Hill', 'Andre Diaz', 'Dan Ray', 'Luka Antić', 'Tim Yu')).toEqual([
    'Andre Diaz',
    'Luka Antić',
    'Bryan Hill',
    'Dan Ray',
  ]);
});

it('counts the second half of a double name as a start, and wants every word', () => {
  expect(search('van', 'Ivan Oss', 'Kofi Lowry-Vance')).toEqual(['Kofi Lowry-Vance', 'Ivan Oss']);
  expect(search('doncic lu', 'Luka Dončić', 'Luka Garza')).toEqual(['Luka Dončić']);
});
