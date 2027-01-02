#!/usr/bin/env node
/**
 * Drift guard for the committed gateway OpenAPI document.
 *
 * packages/lib.api/openapi/gateway.json is generated from the gateway's route
 * schemas (services/gateway/scripts/generate-openapi.ts), and the frontend's
 * typed client types (packages/lib.api/src/generated/gateway-api.ts) are
 * generated from it with openapi-typescript. If a route's schema changes and
 * either is not regenerated, the frontend type-checks against a stale
 * contract. This guard regenerates every artifact into a tmpdir and fails when
 * a committed copy differs. Caller fix: run `pnpm openapi:generate` and commit
 * the result. Same regenerate-then-diff pattern as check:proto-fresh.
 *
 * Run via `node scripts/check-openapi-fresh.mjs` or `pnpm check:openapi-fresh`
 * (wired into `ci:local` and the workspace-drift job in ci.yml). The generator
 * imports the gateway, so build its workspace deps first on a clean checkout:
 * `pnpm exec turbo build --filter=@adopt-dont-shop/service.gateway^...`.
 */
import { spawnSync } from 'child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { basename, join, dirname, relative } from 'path';
import { fileURLToPath } from 'url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const run = (command, args) => {
  const result = spawnSync(command, args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  if (result.status !== 0) {
    console.error(`\`${command} ${args.join(' ')}\` failed:`);
    console.error(result.stdout?.toString() ?? '');
    console.error(result.stderr?.toString() ?? '');
    process.exit(1);
  }
};

/**
 * Each generated artifact, in generation order: where the committed copy lives,
 * and how to write a fresh copy to `outPath`. `fresh` maps the names of the
 * artifacts generated so far to their fresh paths, so the client types are
 * generated from the fresh spec, not the committed one.
 */
export const ARTIFACTS = [
  {
    name: 'spec',
    committed: join(ROOT, 'packages', 'lib.api', 'openapi', 'gateway.json'),
    generate: outPath =>
      run('pnpm', [
        '--filter',
        '@adopt-dont-shop/service.gateway',
        'exec',
        'tsx',
        'scripts/generate-openapi.ts',
        '--out',
        outPath,
      ]),
  },
  {
    name: 'types',
    committed: join(ROOT, 'packages', 'lib.api', 'src', 'generated', 'gateway-api.ts'),
    generate: (outPath, fresh) =>
      run('pnpm', [
        '--filter',
        '@adopt-dont-shop/lib.api',
        'exec',
        'node',
        'scripts/openapi-types.mjs',
        fresh.spec,
        '-o',
        outPath,
      ]),
  },
];

/**
 * Returns the committed paths whose content differs from the fresh copy (a
 * missing committed file counts as different).
 * @param {{ committed: string; fresh: string }[]} pairs
 */
export function findStaleArtifacts(pairs) {
  return pairs
    .filter(
      ({ committed, fresh }) =>
        !existsSync(committed) || readFileSync(committed, 'utf8') !== readFileSync(fresh, 'utf8')
    )
    .map(({ committed }) => committed);
}

function main() {
  const tmp = mkdtempSync(join(tmpdir(), 'openapi-fresh-'));
  try {
    const fresh = {};
    const pairs = ARTIFACTS.map(artifact => {
      const outPath = join(tmp, basename(artifact.committed));
      artifact.generate(outPath, fresh);
      fresh[artifact.name] = outPath;
      return { committed: artifact.committed, fresh: outPath };
    });
    const stale = findStaleArtifacts(pairs);
    if (stale.length === 0) {
      console.log(
        'OK — the committed OpenAPI spec and client types match the gateway route schemas.'
      );
      return;
    }
    console.error('Committed OpenAPI artifacts are STALE:');
    stale.forEach(path => console.error(`  - ${relative(ROOT, path)}`));
    console.error('Run `pnpm openapi:generate` and commit the result.');
    process.exit(1);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
