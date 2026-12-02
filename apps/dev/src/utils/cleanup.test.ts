import { describe, expect, it } from 'vitest';

import { cleanupFor } from './cleanup';

describe('cleanupFor', () => {
  it('removes a whole kit with one delete-kit call', () => {
    expect(
      cleanupFor(
        'demo.create-kit',
        {},
        { rescueId: 'r1', adopterUserId: 'u1', adminUserId: 'u2', moderatorUserId: 'u3' }
      )
    ).toEqual({ command: 'demo.delete-kit', args: { rescueId: 'r1', userIds: 'u1,u2,u3' } });
  });

  it.each([
    ['demo.create-rescue', {}, { rescueId: 'r1' }, 'demo.delete-rescue', { rescueId: 'r1' }],
    ['demo.create-adopter', {}, { userId: 'u1' }, 'demo.delete-adopter', { userId: 'u1' }],
    [
      'demo.create-pets',
      { rescueId: 'r1' },
      { rescueId: 'r1' },
      'demo.delete-pets',
      { rescueId: 'r1' },
    ],
  ])('undoes %s with its delete command', (command, args, result, deleteCommand, deleteArgs) => {
    expect(cleanupFor(command, args, result)).toEqual({ command: deleteCommand, args: deleteArgs });
  });

  // create-application's result has no rescue id; the request it was made with does.
  it('takes the rescue of an application from the request', () => {
    expect(
      cleanupFor('demo.create-application', { rescueId: 'r1' }, { applicationId: 'a1' })
    ).toEqual({
      command: 'demo.delete-application',
      args: { applicationId: 'a1', rescueId: 'r1' },
    });
  });

  it('has no cleanup when the result lacks an id it needs, or for another command', () => {
    expect(cleanupFor('demo.create-rescue', {}, {})).toBeNull();
    expect(cleanupFor('demo.create-kit', {}, { rescueId: 'r1' })).toBeNull();
    expect(cleanupFor('pets.update-status', {}, { petId: 'p1' })).toBeNull();
  });
});
