// withTestDatabase — real-Postgres integration test harness (ADS-1315).
//
// Service tests otherwise run entirely against mocks (fake pg.Pool, fake
// NATS), so SQL correctness and the events transactional-outbox seam are
// never exercised against a real database. This harness creates a
// throwaway schema, runs the owning service's own migrations against it
// (the same `runMigrations` used by `db:migrate` and by container boot —
// see @adopt-dont-shop/db), yields a real `pg.Pool` scoped to that schema,
// and drops the schema afterwards.
//
// Only runs when a real Postgres is reachable. Callers must guard their
// `describe` block with `describe.skipIf(!process.env.DATABASE_URL)` so the
// suite is visibly SKIPPED (not silently passed) when no database is
// configured — see docs/testing.md for the pattern and how to run these
// locally / in CI.
import { randomBytes } from 'node:crypto';

import { createDbClient, runMigrations, type DbClient } from '@adopt-dont-shop/db';
import { Client } from 'pg';
import { register as registerTsxLoader } from 'tsx/esm/api';

// node-pg-migrate dynamically loads each migration file by path. A plain
// self-contained `.ts` migration file loads fine under Node's own native
// TypeScript support with no help needed. But some real migrations (e.g.
// services/auth/src/migrations/027_encrypt_totp_secrets.ts) import a sibling
// module via its compiled `.js` specifier (the standard NodeNext-resolution
// pattern) — resolving that `.js` specifier back to the `.ts` source is a
// loader-hook feature `pnpm db:migrate` gets from running under `tsx`, not
// something Node's native TS support does on its own. `registerTsxLoader`
// opts a `withTestDatabase` call into the same tsx loader so those
// migrations behave identically under Vitest.
//
// Deliberately NOT the default: registering it unconditionally broke a
// migrations directory generated in-process by a test that also imports
// (directly or transitively) the same source file the migration re-exports
// from — tsx's loader turned that into a genuine `require(esm)`-in-a-cycle
// failure that doesn't happen under Node's native loader. Opt in only when
// the target migrations actually need it (see docs/testing.md).
let tsxLoaderRegistered = false;
function ensureTsxLoaderRegistered(): void {
  if (tsxLoaderRegistered) {
    return;
  }
  registerTsxLoader();
  tsxLoaderRegistered = true;
}

export type WithTestDatabaseOptions = {
  // Prefix for the throwaway schema name (e.g. the owning service or
  // package, "auth" / "events"). Combined with a random suffix so
  // concurrently-running test files never collide on the same schema —
  // unless `exactSchemaName` is set (see below).
  schemaPrefix: string;
  // Use `schemaPrefix` verbatim as the schema name instead of appending a
  // random suffix. Needed only when a service's committed migrations
  // reference their own schema by LITERAL name in raw SQL (`pgm.sql(...)`)
  // rather than through node-pg-migrate's schema-aware table helpers or an
  // unqualified identifier resolved via search_path — e.g.
  // services/auth/src/migrations/025_hash_refresh_tokens.ts runs
  // `UPDATE auth.refresh_tokens ...`, which only resolves against a schema
  // actually named "auth". Fixing that migration is not an option (CLAUDE.md:
  // never modify a shipped migration), so the harness accommodates it
  // instead. Callers that set this are responsible for not running two
  // suites against the same exact schema name concurrently — safe for the
  // common case of sequential `it` blocks within one test file.
  exactSchemaName?: boolean;
  // Absolute path to the migrations directory `runMigrations` should apply
  // — the same directory the service's own `db:migrate` script points at.
  migrationsDir: string;
  // Register tsx's module loader before running migrations — needed only
  // when a migration in `migrationsDir` imports a sibling module via a
  // `.js` specifier that resolves to a `.ts` file (see the module comment
  // above `ensureTsxLoaderRegistered`). Defaults to false; most services'
  // migrations don't need it.
  registerTsxLoader?: boolean;
  // Defaults to process.env.DATABASE_URL. Override for a test that needs a
  // different target (rare — most callers should rely on the env var so
  // ci.yml's `test-services` job needs no per-package wiring).
  databaseUrl?: string;
};

// Matches the schema-name convention used elsewhere (services/*, migrate.ts)
// — validated so a malformed prefix fails fast rather than producing SQL
// that silently does the wrong thing.
const SAFE_PREFIX = /^[A-Za-z_][A-Za-z0-9_]*$/;

// An exact schema name is a real service schema name ("pets", "auth"), and
// the cleanup below drops it with CASCADE. If DATABASE_URL points at a
// populated database (a dev stack), that would wipe real data — so refuse
// a schema that already exists instead of migrating into it.
//
// The claim is the CREATE itself, not a look followed by a create: test files
// run in parallel, and two that both looked while the schema was absent would
// both migrate into it, then each drop it under the other.
// Postgres reports a schema that is already there as duplicate_schema, and
// one that another connection is creating at the same instant as a unique
// violation on the catalog's name index.
const SCHEMA_TAKEN_CODES = ['42P06', '23505'];

const isSchemaTaken = (err: unknown): boolean =>
  typeof err === 'object' &&
  err !== null &&
  'code' in err &&
  typeof err.code === 'string' &&
  SCHEMA_TAKEN_CODES.includes(err.code);

async function claimAbsentSchema(databaseUrl: string, schema: string): Promise<void> {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query(`CREATE SCHEMA "${schema}"`);
  } catch (err) {
    if (!isSchemaTaken(err)) {
      throw err;
    }
    throw new Error(
      `withTestDatabase: schema "${schema}" already exists. exactSchemaName drops the schema ` +
        'after the test, so point DATABASE_URL at a disposable database, not one with real data.'
    );
  } finally {
    await client.end();
  }
}

// Drop a schema this harness created, on a connection of its own. Used when
// setup fails part-way: no pool exists yet, and the caller never receives a
// `drop`, so nothing else would remove the half-migrated schema (and with an
// exact name, the next file's guard would then refuse to run).
async function dropSchemaQuietly(databaseUrl: string, schema: string): Promise<void> {
  const client = new Client({ connectionString: databaseUrl });
  try {
    await client.connect();
    await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  } catch {
    // Best-effort, like `drop`: the setup error is the one worth reporting.
  } finally {
    try {
      await client.end();
    } catch {
      // Same: never let teardown mask the setup error.
    }
  }
}

// node-pg-migrate's lock covers the whole database, and in CI every service's
// real-Postgres suites migrate the same one at once. The runner's default wait
// (about 16 seconds in all) is sized for services booting and can run out there.
// This waits about 81 seconds, inside the suites' 120-second setup timeout.
const MIGRATION_LOCK_MAX_RETRIES = 26;

export type TestDatabase = {
  // A real `pg.Pool` scoped to the migrated schema.
  pool: DbClient;
  // Drop the schema and close the pool. Best-effort: a failure to drop must
  // not mask the test's own result behind a teardown error.
  drop: () => Promise<void>;
};

/**
 * Create and migrate a throwaway Postgres schema, and return a pool scoped
 * to it plus a `drop` to call when done.
 *
 * Use this from `beforeAll` / `afterAll` when a file's tests can share one
 * schema: creating it and running every migration is most of the cost of a
 * real-Postgres test, so doing it once per file instead of once per test
 * keeps each test well inside Vitest's timeout on a loaded CI runner. Reset
 * the rows the tests touch between tests (e.g. TRUNCATE in `beforeEach`).
 * For a single self-contained test, `withTestDatabase` is simpler.
 *
 * @throws if DATABASE_URL is not set (directly or via `options.databaseUrl`)
 *   — callers should never reach this in CI because the describe block
 *   should already be skipped; this is a fail-fast guard for local misuse.
 */
export async function createTestDatabase(options: WithTestDatabaseOptions): Promise<TestDatabase> {
  if (!SAFE_PREFIX.test(options.schemaPrefix)) {
    throw new Error(
      `withTestDatabase: invalid schemaPrefix "${options.schemaPrefix}" (must match ${SAFE_PREFIX})`
    );
  }

  const databaseUrl = options.databaseUrl ?? process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error(
      'withTestDatabase requires DATABASE_URL (directly, or via options.databaseUrl). ' +
        'Guard the calling describe block with describe.skipIf(!process.env.DATABASE_URL) ' +
        'so the suite is visibly skipped rather than reaching this error — see docs/testing.md.'
    );
  }

  if (options.registerTsxLoader) {
    ensureTsxLoaderRegistered();
  }

  const schema = options.exactSchemaName
    ? options.schemaPrefix
    : `${options.schemaPrefix}_test_${randomBytes(4).toString('hex')}`;

  if (options.exactSchemaName) {
    await claimAbsentSchema(databaseUrl, schema);
  }

  // From here the schema is ours (the exact-name guard above created it), so
  // a failure while building it must not leave it behind.
  try {
    await runMigrations({
      databaseUrl,
      schema,
      migrationsDir: options.migrationsDir,
      maxRetries: MIGRATION_LOCK_MAX_RETRIES,
    });
  } catch (error) {
    await dropSchemaQuietly(databaseUrl, schema);
    throw error;
  }

  const pool = createDbClient({ connectionString: databaseUrl, schema });

  return {
    pool,
    drop: async () => {
      // Best-effort cleanup — a failure to drop the throwaway schema must not
      // mask the test's own passing result or failure behind a teardown error.
      // CI Postgres containers are ephemeral anyway.
      await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`).catch(() => {});
      await pool.end();
    },
  };
}

/**
 * Run `fn` against a real, migrated, throwaway Postgres schema, then drop it.
 *
 * @throws if DATABASE_URL is not set (directly or via `options.databaseUrl`)
 *   — callers should never reach this in CI because the describe block
 *   should already be skipped; this is a fail-fast guard for local misuse.
 */
export async function withTestDatabase<T>(
  options: WithTestDatabaseOptions,
  fn: (pool: DbClient) => Promise<T>
): Promise<T> {
  const db = await createTestDatabase(options);
  try {
    return await fn(db.pool);
  } finally {
    await db.drop();
  }
}
