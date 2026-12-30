import css from './index.css?raw';
import { BADGE_COLORS } from './lib/leagueBadge';
import parquet from './parquet.svg?raw';

const token = (name: string) => {
  const value = new RegExp(`--${name}: (#[0-9a-f]{6});`).exec(css)?.[1];
  if (!value) throw new Error(`No color --${name} in index.css`);
  return value;
};

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((start) => {
    const share = parseInt(hex.slice(start, start + 2), 16) / 255;
    return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(one: string, other: string): number {
  const [dark, light] = [luminance(one), luminance(other)].sort((a, b) => a - b) as [
    number,
    number,
  ];
  return (light + 0.05) / (dark + 0.05);
}

const WHITE = '#ffffff';
const GREEN_FOCUS = '#ffd08f';
const strips = [...new Set(parquet.match(/#[0-9a-f]{6}/g))].filter((color) => color !== '#5b3410');

it.each([
  ['ink on neon', token('ink'), token('neon')],
  ['dark neon on white', token('neon-dark'), WHITE],
  ['dark neon on its tint', token('neon-dark'), token('neon-tint')],
  ['soft ink on white', token('ink-soft'), WHITE],
  ['soft ink on shaded boards', token('ink-soft'), token('board-shade')],
  ['links on shaded boards', token('neon-dark'), token('board-shade')],
  ['ink on my label', token('ink'), token('neon-tint')],
  ["ink on the bot's orange", token('ink'), token('bot')],
  ['ink on the sample sign', token('ink'), token('sign')],
  ['ink on Questionable', token('ink'), token('maybe')],
  ['ink on Retired', token('ink'), token('line')],
  ['ink on gold', token('ink'), token('gold')],
  ['gold on the deep green', token('gold'), token('court-deep')],
  ['white on a problem', WHITE, token('bad')],
  ['good on white', token('good'), WHITE],
  ['bad on white', token('bad'), WHITE],
  ['white on the paint', WHITE, token('court')],
  ['the teams of one season', token('ink-soft'), token('board-shade')],
  ['dividers in the standings', token('court-deep'), token('line')],
  ['pale lines on the header', token('line'), token('court-deep')],
  ...Array.from({ length: BADGE_COLORS }, (_, n) => [`league ${n}`, WHITE, token(`badge-${n}`)]),
] as [string, string, string][])('text: %s is at least 4.5 to 1', (_name, text, background) => {
  expect(contrast(text, background)).toBeGreaterThanOrEqual(4.5);
});

it.each([
  ['team choice border on white', token('control'), WHITE],
  ['chosen team border on its tint', token('neon-dark'), token('neon-tint')],
  ['focus on white', token('ink'), WHITE],
  ['focus on the paint', GREEN_FOCUS, token('court')],
  ['focus on the header', GREEN_FOCUS, token('court-deep')],
  ['neon line on the header', token('neon'), token('court-deep')],
  ["focus and chance bar on the bot's orange", token('ink'), token('bot')],
  ["edge of the bot's bar on its track", token('ink'), token('board-shade')],
  ['back button on the paint', WHITE, token('court')],
  ...strips.map((strip) => [`focus on wood ${strip}`, token('ink'), strip]),
] as [string, string, string][])('controls: %s is at least 3 to 1', (_name, line, background) => {
  expect(contrast(line, background)).toBeGreaterThanOrEqual(3);
});

it('has a class for every color of a league', () => {
  expect(css.match(/^\.league-badge-\d/gm)).toHaveLength(BADGE_COLORS);
});

it('knows the real floor and focus colors', () => {
  expect(strips).toHaveLength(4);
  expect(css).toContain(`--focus: ${GREEN_FOCUS};`);
});
