import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { createTestDatabaseMock } = vi.hoisted(() => ({ createTestDatabaseMock: vi.fn() }));

vi.mock('@adopt-dont-shop/test-utils', () => ({ createTestDatabase: createTestDatabaseMock }));

vi.mock('pg', () => ({
  default: {
    Client: class {
      connect = async () => undefined;
      query = async () => ({ rows: [] });
      end = async () => undefined;
    },
  },
}));

import { createExclusiveTestDatabase } from './exclusive-test-database.js';

const OPTIONS = {
  schemaPrefix: 'rescue',
  exactSchemaName: true,
  migrationsDir: '/migrations',
} as const;

const SCHEMA_TAKEN = new Error(
  'withTestDatabase: schema "rescue" already exists. exactSchemaName drops the schema after the test'
);

/**
 * Rescue's migrations name their own schema literally, so every integration file runs in a schema
 * called "rescue". Vitest runs files in parallel, so a file that finds the schema taken waits for
 * the other file to drop it instead of failing.
 */
describe('createExclusiveTestDatabase', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    createTestDatabaseMock.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns the database straight away when the schema is free', async () => {
    const db = { pool: {}, drop: vi.fn() };
    createTestDatabaseMock.mockResolvedValue(db);

    await expect(createExclusiveTestDatabase(OPTIONS)).resolves.toBe(db);
    expect(createTestDatabaseMock).toHaveBeenCalledTimes(1);
    expect(createTestDatabaseMock).toHaveBeenCalledWith(OPTIONS);
  });

  it('waits while another file holds the schema, then takes it', async () => {
    const db = { pool: {}, drop: vi.fn() };
    createTestDatabaseMock
      .mockRejectedValueOnce(SCHEMA_TAKEN)
      .mockRejectedValueOnce(SCHEMA_TAKEN)
      .mockResolvedValue(db);

    const pending = createExclusiveTestDatabase(OPTIONS);
    await vi.advanceTimersByTimeAsync(5_000);

    await expect(pending).resolves.toBe(db);
    expect(createTestDatabaseMock).toHaveBeenCalledTimes(3);
  });

  it('does not hide any other failure', async () => {
    createTestDatabaseMock.mockRejectedValue(new Error('connection refused'));

    await expect(createExclusiveTestDatabase(OPTIONS)).rejects.toThrow('connection refused');
    expect(createTestDatabaseMock).toHaveBeenCalledTimes(1);
  });

  it('gives up with the original error when the schema never frees up', async () => {
    createTestDatabaseMock.mockRejectedValue(SCHEMA_TAKEN);

    const pending = createExclusiveTestDatabase(OPTIONS);
    const outcome = expect(pending).rejects.toThrow('already exists');
    await vi.advanceTimersByTimeAsync(200_000);

    await outcome;
  });
});
