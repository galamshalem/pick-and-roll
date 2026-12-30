import { readWayBack, type WayBackState } from './wayBack';

it('remembers a long way through players and teams, but not without an end', () => {
  let state: WayBackState = {};
  for (let step = 0; step < 100; step += 1) {
    state = readWayBack({ fromPlayer: { path: `/players/${step}`, label: `${step}`, state } });
  }
  const steps: string[] = [];
  for (let place = state.fromPlayer; place; place = place.state?.fromPlayer)
    steps.push(place.label);
  expect(steps).toHaveLength(20);
  expect(steps[0]).toBe('99');
});

it('ignores a state that it does not know', () => {
  expect(readWayBack('old').fromPlayer).toBeUndefined();
  expect(readWayBack({ fromPlayer: { path: 1 } }).fromPlayer).toBeUndefined();
  expect(
    readWayBack({ fromPlayer: { path: '/', label: 'a', state: 'x' } }).fromPlayer?.state
      ?.fromPlayer,
  ).toBeUndefined();
});
