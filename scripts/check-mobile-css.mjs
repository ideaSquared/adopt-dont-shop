#!/usr/bin/env node
/**
 * Mobile-CSS debt ratchet.
 *
 * Counts two patterns in `.css.ts` files that cause layout problems on phones, and in the default
 * (check) mode fails (exit 1) if either count has RISEN above its ceiling in
 * `mobile-css-threshold.json`. Same model as `scripts/check-design-tokens.mjs`.
 *
 *   node scripts/check-mobile-css.mjs            # report + gate
 *   node scripts/check-mobile-css.mjs --ratchet  # lower each ceiling to the current count
 *
 *   viewportHeight   `100vh`: on phones the browser toolbars take part of that height, so a
 *                    full-height shell is taller than the visible screen. Use `100dvh`.
 *   hardWidthQuery   a literal `(max-width: …)` / `(min-width: …)` media query. Use
 *                    `media.up(name)` / `media.down(name)` from `lib.components/theme` so every
 *                    component switches at the same widths.
 *
 * Scanned: `apps/*\/src` and `packages/lib.*\/src`, non-test and non-story `.css.ts` files.
 * Block and `//` comments are ignored; a line counts at most once per category.
 */
import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

import { listCssTsFiles, ratchetCeiling, stripComments } from './check-design-tokens.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const THRESHOLD_PATH = join(ROOT, 'mobile-css-threshold.json');

export const CATEGORIES = ['viewportHeight', 'hardWidthQuery'];

const VIEWPORT_HEIGHT_RE = /(?<![\w.-])100vh\b/;
const WIDTH_QUERY_RE = /\(\s*(?:max|min)-width\s*:/;

/** @param {string} line */
export function categoriesForLine(line) {
  const checks = {
    viewportHeight: VIEWPORT_HEIGHT_RE.test(line),
    hardWidthQuery: WIDTH_QUERY_RE.test(line),
  };
  return CATEGORIES.filter(category => checks[category]);
}

/** @param {string} source */
export function countInSource(source) {
  const counts = Object.fromEntries(CATEGORIES.map(category => [category, 0]));
  for (const line of stripComments(source).split('\n')) {
    for (const category of categoriesForLine(line)) counts[category] += 1;
  }
  return counts;
}

const addCounts = (a, b) =>
  Object.fromEntries(CATEGORIES.map(category => [category, a[category] + b[category]]));

/** `apps/<app>/src` and `packages/lib.<name>/src` that exist under `root`. */
export function sourceDirs(root) {
  const children = (parent, keep) =>
    existsSync(join(root, parent))
      ? readdirSync(join(root, parent), { withFileTypes: true })
          .filter(entry => entry.isDirectory() && keep(entry.name))
          .map(entry => `${parent}/${entry.name}/src`)
      : [];
  return [
    ...children('apps', () => true),
    ...children('packages', name => name.startsWith('lib.')),
  ];
}

/** @param {string} root */
export function countForRoot(root) {
  let totals = Object.fromEntries(CATEGORIES.map(category => [category, 0]));
  for (const rel of sourceDirs(root)) {
    for (const file of listCssTsFiles(join(root, rel))) {
      totals = addCounts(totals, countInSource(readFileSync(file, 'utf8')));
    }
  }
  return totals;
}

/** Lower each ceiling to the measured count; never raise one. */
export function ratchetCeilings(ceilings, measured) {
  return Object.fromEntries(
    CATEGORIES.map(category => [
      category,
      ratchetCeiling(ceilings[category] ?? measured[category], measured[category]),
    ])
  );
}

/** Categories whose measured count exceeds their ceiling (no ceiling means not gated). */
export function findViolations(ceilings, measured) {
  return CATEGORIES.filter(
    category => ceilings[category] !== undefined && measured[category] > ceilings[category]
  ).map(category => ({
    category,
    count: measured[category],
    ceiling: ceilings[category],
    delta: measured[category] - ceilings[category],
  }));
}

const ADVICE = {
  viewportHeight: 'Use `100dvh` (with a `100vh` fallback only if you must) instead of `100vh`.',
  hardWidthQuery: 'Use `media.up(name)` / `media.down(name)` from `lib.components/theme`.',
};

function main() {
  const totals = countForRoot(ROOT);
  const report = [
    '# Mobile-CSS debt',
    '',
    '| Category | Lines |',
    '| --- | --- |',
    ...CATEGORIES.map(category => `| ${category} | ${totals[category]} |`),
    '',
  ].join('\n');
  console.log(report);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${report}\n`);

  const ceilings = existsSync(THRESHOLD_PATH)
    ? (JSON.parse(readFileSync(THRESHOLD_PATH, 'utf8')).ceilings ?? {})
    : {};

  if (process.argv.includes('--ratchet')) {
    const next = ratchetCeilings(ceilings, totals);
    writeFileSync(THRESHOLD_PATH, `${JSON.stringify({ ceilings: next }, null, 2)}\n`);
    console.log(`Wrote ${THRESHOLD_PATH}`);
    return;
  }

  const violations = findViolations(ceilings, totals);
  for (const { category, count, ceiling, delta } of violations) {
    console.error(
      `Mobile-CSS debt increased in "${category}": ${count} lines exceed the ceiling of ${ceiling} (+${delta}). ${ADVICE[category]}`
    );
  }
  if (violations.length > 0) process.exit(1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
