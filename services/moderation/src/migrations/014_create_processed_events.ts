import type { MigrationBuilder } from 'node-pg-migrate';

// Inbound-event idempotency ledger (see claimEvent in @adopt-dont-shop/events).
//
// The sanction subscriber is at-least-once: a redelivered
// `moderation.sanctionRequested` must not call auth a second time (each call
// stages another auth.actionTaken audit event). It records the event here once
// auth has accepted or permanently refused it. Key is (consumer, event_id) so
// distinct subscribers never collide.

export const up = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.createTable('processed_events', {
    consumer: { type: 'text', notNull: true },
    event_id: { type: 'text', notNull: true },
    processed_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.addConstraint('processed_events', 'processed_events_pkey', {
    primaryKey: ['consumer', 'event_id'],
  });
};

export const down = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.dropTable('processed_events');
};
