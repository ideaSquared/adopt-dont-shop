import pg from 'pg';

import { createTestDatabase, type TestDatabase } from '@adopt-dont-shop/test-utils';

type Options = Parameters<typeof createTestDatabase>[0];

// Rescue's committed migrations name their schema literally (`rescue.invitations`, and so on), so
// every integration file here has to run in a schema called "rescue". Vitest runs files in
// parallel against one database, and the harness refuses a schema that already exists (it will not
// migrate into or drop another file's schema). A file that finds it taken therefore waits for the
// other file to drop it, and fails with the harness's own error if that never happens.
const RETRY_DELAY_MS = 1_000;
const GIVE_UP_AFTER_MS = 100_000;

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

const isSchemaTaken = (err: unknown): boolean =>
  err instanceof Error && /schema ".*" already exists/.test(err.message);

// The harness checks "is the schema absent?" and then creates it, which is not atomic: two files
// starting together can both pass the check and migrate the same schema. A session advisory lock,
// held on its own connection from before the check until the database is dropped, makes the wait
// real. The retry loop below stays as a backstop for a schema left behind by an earlier run.
const LOCK_KEY = 'adopt-dont-shop:rescue-test-schema';

const takeSchemaLock = async (databaseUrl: string): Promise<() => Promise<void>> => {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  await client.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [LOCK_KEY]);
  return () => client.end();
};

export const createExclusiveTestDatabase = async (options: Options): Promise<TestDatabase> => {
  const databaseUrl = options.databaseUrl ?? process.env.DATABASE_URL;
  const release = databaseUrl ? await takeSchemaLock(databaseUrl) : async () => undefined;
  const deadline = Date.now() + GIVE_UP_AFTER_MS;
  try {
    for (;;) {
      try {
        const db = await createTestDatabase(options);
        const drop = db.drop.bind(db);
        db.drop = async () => {
          try {
            await drop();
          } finally {
            await release();
          }
        };
        return db;
      } catch (err) {
        if (!isSchemaTaken(err) || Date.now() >= deadline) {
          throw err;
        }
        await sleep(RETRY_DELAY_MS);
      }
    }
  } catch (err) {
    await release();
    throw err;
  }
};
