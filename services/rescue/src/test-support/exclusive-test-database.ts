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

export const createExclusiveTestDatabase = async (options: Options): Promise<TestDatabase> => {
  const deadline = Date.now() + GIVE_UP_AFTER_MS;
  for (;;) {
    try {
      return await createTestDatabase(options);
    } catch (err) {
      if (!isSchemaTaken(err) || Date.now() >= deadline) {
        throw err;
      }
      await sleep(RETRY_DELAY_MS);
    }
  }
};
