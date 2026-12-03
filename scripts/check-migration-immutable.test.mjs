import { describe, expect, it } from 'vitest';

import { findChangedShippedMigrations } from './check-migration-immutable.mjs';

describe('findChangedShippedMigrations', () => {
  it('flags a modified migration', () => {
    const diff = 'M\tservices/auth/src/migrations/001_create_users.ts';
    expect(findChangedShippedMigrations(diff)).toEqual([
      'services/auth/src/migrations/001_create_users.ts',
    ]);
  });

  it('flags a deleted migration', () => {
    const diff = 'D\tservices/pets/src/migrations/004_add_breeds.ts';
    expect(findChangedShippedMigrations(diff)).toEqual([
      'services/pets/src/migrations/004_add_breeds.ts',
    ]);
  });

  it('flags the old path of a renamed migration', () => {
    const diff =
      'R090\tservices/chat/src/migrations/002_a.ts\tservices/chat/src/migrations/002_b.ts';
    expect(findChangedShippedMigrations(diff)).toEqual(['services/chat/src/migrations/002_a.ts']);
  });

  it('allows a newly added migration', () => {
    const diff = 'A\tservices/auth/src/migrations/009_add_column.ts';
    expect(findChangedShippedMigrations(diff)).toEqual([]);
  });

  it('ignores changes to files that are not numbered migrations', () => {
    const diff = [
      'M\tservices/auth/src/migrations/helpers.ts',
      'M\tservices/auth/src/handlers.ts',
    ].join('\n');
    expect(findChangedShippedMigrations(diff)).toEqual([]);
  });

  describe('when two migrations on the base branch share a number', () => {
    const base = [
      'services/auth/src/migrations/042_a.ts',
      'services/auth/src/migrations/043_first.ts',
      'services/auth/src/migrations/043_second.ts',
      'services/pets/src/migrations/043_other_service.ts',
    ];

    it('allows renumbering one of them when its contents are unchanged', () => {
      const diff =
        'R100\tservices/auth/src/migrations/043_second.ts\tservices/auth/src/migrations/044_second.ts';
      expect(findChangedShippedMigrations(diff, base)).toEqual([]);
    });

    it('still flags the renumbering when the contents changed', () => {
      const diff =
        'R090\tservices/auth/src/migrations/043_second.ts\tservices/auth/src/migrations/044_second.ts';
      expect(findChangedShippedMigrations(diff, base)).toEqual([
        'services/auth/src/migrations/043_second.ts',
      ]);
    });

    it('still flags a rename that changes more than the number', () => {
      const diff =
        'R100\tservices/auth/src/migrations/043_second.ts\tservices/auth/src/migrations/044_renamed.ts';
      expect(findChangedShippedMigrations(diff, base)).toEqual([
        'services/auth/src/migrations/043_second.ts',
      ]);
    });

    it('still flags renumbering a migration whose number is unique in its service', () => {
      const diff =
        'R100\tservices/auth/src/migrations/042_a.ts\tservices/auth/src/migrations/045_a.ts';
      expect(findChangedShippedMigrations(diff, base)).toEqual([
        'services/auth/src/migrations/042_a.ts',
      ]);
      const otherService =
        'R100\tservices/pets/src/migrations/043_other_service.ts\tservices/pets/src/migrations/044_other_service.ts';
      expect(findChangedShippedMigrations(otherService, base)).toEqual([
        'services/pets/src/migrations/043_other_service.ts',
      ]);
    });
  });
});
