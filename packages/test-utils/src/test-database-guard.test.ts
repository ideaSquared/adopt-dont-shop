// The exact-schema guard, without a real Postgres: pg and the migration
// runner are faked so this runs everywhere (the real-database round trip
// lives in test-database.test.ts, gated on DATABASE_URL).
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { clientQuery, runMigrations, createDbClient } = vi.hoisted(() => ({
  clientQuery: vi.fn(),
  runMigrations: vi.fn(),
  createDbClient: vi.fn(),
}));

vi.mock('pg', () => ({
  Client: class {
    connect = vi.fn();
    query = clientQuery;
    end = vi.fn();
  },
}));
vi.mock('@adopt-dont-shop/db', () => ({ runMigrations, createDbClient }));

import { withTestDatabase } from './test-database.js';

const OPTIONS = {
  schemaPrefix: 'pets',
  exactSchemaName: true,
  migrationsDir: '/migrations',
  databaseUrl: 'postgres://dev-db',
};

// What Postgres answers to CREATE SCHEMA for a schema that is already there.
const SCHEMA_EXISTS = Object.assign(new Error('schema "pets" already exists'), { code: '42P06' });

describe('withTestDatabase with an exact schema name', () => {
  beforeEach(() => {
    clientQuery.mockReset();
    runMigrations.mockReset();
    createDbClient.mockReset();
  });

  it('refuses a schema that already exists, before migrating into it or dropping it', async () => {
    clientQuery.mockRejectedValue(SCHEMA_EXISTS);
    const fn = vi.fn();

    await expect(withTestDatabase(OPTIONS, fn)).rejects.toThrow(
      /schema "pets" already exists.*disposable database/
    );
    expect(runMigrations).not.toHaveBeenCalled();
    expect(fn).not.toHaveBeenCalled();
  });

  it('migrates and runs the test when the schema does not exist yet', async () => {
    clientQuery.mockResolvedValue({ rows: [] });
    const pool = { query: vi.fn().mockResolvedValue({}), end: vi.fn() };
    createDbClient.mockReturnValue(pool);

    const result = await withTestDatabase(OPTIONS, async () => 'ran');

    expect(result).toBe('ran');
    expect(runMigrations).toHaveBeenCalledWith(expect.objectContaining({ schema: 'pets' }));
    expect(pool.query).toHaveBeenCalledWith('DROP SCHEMA IF EXISTS "pets" CASCADE');
  });

  it('waits longer than a service boot would for other suites to finish migrating', async () => {
    clientQuery.mockResolvedValue({ rows: [] });
    createDbClient.mockReturnValue({ query: vi.fn().mockResolvedValue({}), end: vi.fn() });

    await withTestDatabase(OPTIONS, async () => undefined);

    expect(runMigrations).toHaveBeenCalledWith(expect.objectContaining({ maxRetries: 26 }));
  });

  it('drops the schema it created when a migration fails, so the next run is not blocked', async () => {
    clientQuery.mockResolvedValue({ rows: [] });
    runMigrations.mockRejectedValue(new Error('migration 003 failed'));
    const fn = vi.fn();

    await expect(withTestDatabase(OPTIONS, fn)).rejects.toThrow('migration 003 failed');

    expect(fn).not.toHaveBeenCalled();
    expect(clientQuery).toHaveBeenCalledWith('DROP SCHEMA IF EXISTS "pets" CASCADE');
  });

  it('does not drop a pre-existing schema when the guard refuses it', async () => {
    clientQuery.mockRejectedValue(SCHEMA_EXISTS);

    await expect(withTestDatabase(OPTIONS, vi.fn())).rejects.toThrow(/already exists/);

    expect(clientQuery).not.toHaveBeenCalledWith(expect.stringContaining('DROP SCHEMA'));
  });
});
