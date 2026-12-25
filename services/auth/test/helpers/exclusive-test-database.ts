import { createTestDatabase, type TestDatabase } from '@adopt-dont-shop/test-utils';

type Options = Parameters<typeof createTestDatabase>[0];

// Auth's SQL and migrations name the "auth" schema literally, so every integration file needs a
// schema of that name, and Vitest runs the files in parallel against one database. The harness
// refuses a schema that already exists, so a file that finds it taken waits for the other to drop
// it. Same approach as services/rescue/src/test-support/exclusive-test-database.ts.
const RETRY_DELAY_MS = 500;
const GIVE_UP_AFTER_MS = 100_000;

const isSchemaTaken = (err: unknown): boolean =>
  err instanceof Error && /schema ".*" already exists/.test(err.message);

export const createExclusiveTestDatabase = async (
  options: Options,
  deadline = Date.now() + GIVE_UP_AFTER_MS
): Promise<TestDatabase> => {
  try {
    return await createTestDatabase(options);
  } catch (err) {
    if (!isSchemaTaken(err) || Date.now() >= deadline) {
      throw err;
    }
    await new Promise<void>(resolve => setTimeout(resolve, RETRY_DELAY_MS));
    return createExclusiveTestDatabase(options, deadline);
  }
};
