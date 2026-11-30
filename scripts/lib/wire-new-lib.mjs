// Central wiring a new lib.* needs so `pnpm check:workspaces` passes with no
// manual edits: the Vite dev alias in vite.shared.config.ts and the
// node_modules mount in docker-compose.dev.yml's x-dev-volumes anchor.
//
// Both edits are plain-text, line-based and pure (string in, string out) so they
// are idempotent and testable against fixtures. If the anchor they edit cannot be
// found they throw instead of guessing, leaving the file untouched.

import fs from 'fs';
import path from 'path';

const PRINT_WIDTH = 100;
const ALIAS_BLOCK_START = /^ {2}const libraryAliases = \{\s*$/;
const ALIAS_BLOCK_END = /^ {2}\};/;
const ALIAS_KEY = /^ {4}'(@adopt-dont-shop\/lib\.[^']+)':/;
const VOLUMES_START = /^x-dev-volumes:/;
const VOLUME_ITEM = /^ {2}- (\S+)\s*$/;

// Insert `newLines` before the first existing entry that sorts after `newKey`,
// or at `fallbackIndex` (the end of the block) when none does.
const insertSorted = (lines, entries, newKey, newLines, fallbackIndex) => {
  const next = entries.find(entry => entry.key > newKey);
  const index = next ? next.lineIndex : fallbackIndex;
  return [...lines.slice(0, index), ...newLines, ...lines.slice(index)];
};

const entriesIn = (lines, from, to, pattern) =>
  lines
    .slice(from, to)
    .map((line, i) => ({ key: line.match(pattern)?.[1], lineIndex: from + i }))
    .filter(entry => entry.key !== undefined);

export const aliasLines = libName => {
  const key = `'@adopt-dont-shop/lib.${libName}'`;
  const target = `'../../packages/lib.${libName}/src'`;
  const oneLine = `    ${key}: resolve(appDir, ${target}),`;
  if (oneLine.length <= PRINT_WIDTH) {
    return [oneLine];
  }
  // Same shape prettier produces for the existing long entries.
  return [`    ${key}: resolve(`, '      appDir,', `      ${target}`, '    ),'];
};

export const addViteAlias = (source, libName) => {
  const lines = source.split('\n');
  const start = lines.findIndex(line => ALIAS_BLOCK_START.test(line));
  const end = start === -1 ? -1 : lines.findIndex((l, i) => i > start && ALIAS_BLOCK_END.test(l));
  if (start === -1 || end === -1) {
    throw new Error(
      "vite.shared.config.ts: could not find the 'const libraryAliases = {' block inside getLibraryAliases(); not editing it. Add the alias by hand."
    );
  }

  const entries = entriesIn(lines, start + 1, end, ALIAS_KEY);
  const newKey = `@adopt-dont-shop/lib.${libName}`;
  if (entries.some(entry => entry.key === newKey)) {
    return source;
  }

  return insertSorted(lines, entries, newKey, aliasLines(libName), end).join('\n');
};

export const addDevVolume = (source, libName) => {
  const lines = source.split('\n');
  const start = lines.findIndex(line => VOLUMES_START.test(line));
  if (start === -1) {
    throw new Error(
      "docker-compose.dev.yml: could not find the top-level 'x-dev-volumes:' anchor; not editing it. Add the mount by hand."
    );
  }

  const blockEnd = lines.findIndex((line, i) => i > start && /^\S/.test(line));
  const stop = blockEnd === -1 ? lines.length : blockEnd;
  // `.:/app` is the bind mount, not a node_modules mount, so it is not part of the sort order.
  const entries = entriesIn(lines, start + 1, stop, VOLUME_ITEM).filter(entry =>
    entry.key.startsWith('/app/')
  );
  if (entries.length === 0) {
    throw new Error(
      "docker-compose.dev.yml: the 'x-dev-volumes' anchor has no '- /app/...' mounts; not editing it."
    );
  }

  const mount = `/app/packages/lib.${libName}/node_modules`;
  if (entries.some(entry => entry.key === mount)) {
    return source;
  }

  const last = entries[entries.length - 1].lineIndex;
  return insertSorted(lines, entries, mount, [`  - ${mount}`], last + 1).join('\n');
};

const readFile = file => {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (error) {
    throw new Error(`cannot read ${file} (${error.message})`);
  }
};

// Compute both edits before anything is written, so a missing anchor aborts the
// generator with nothing created and neither file half-updated.
export const planLibWiring = (rootDir, libName) => {
  const edit = (name, fn) => {
    const file = path.join(rootDir, name);
    const prev = readFile(file);
    return { file, prev, next: fn(prev, libName) };
  };
  return [
    edit('vite.shared.config.ts', addViteAlias),
    edit('docker-compose.dev.yml', addDevVolume),
  ];
};

export const applyLibWiring = plan =>
  plan
    .filter(({ prev, next }) => prev !== next)
    .map(({ file, next }) => {
      fs.writeFileSync(file, next);
      return file;
    });
