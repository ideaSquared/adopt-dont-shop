import type { MigrationBuilder } from 'node-pg-migrate';

// Rescue-inbox application chats — an adopter asks the rescue for help.
//
// An adopter can open a chat about their own application without naming a
// staff member (the client app has no way to learn staff user ids). That chat
// has the adopter as its only participant and belongs to the application's
// rescue as a shared inbox: every staff member of that rescue may read and
// reply, the same rule pet enquiries use. `rescue_inbox` marks such a chat, so
// the access check never widens ordinary two-party application chats.
//
// NOT NULL DEFAULT false is a metadata-only change on Postgres 11+ (no table
// rewrite) and leaves every existing chat private to its participants.

export const up = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.addColumns('chats', {
    rescue_inbox: { type: 'boolean', notNull: true, default: false },
  });
};

export const down = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.dropColumns('chats', ['rescue_inbox']);
};
