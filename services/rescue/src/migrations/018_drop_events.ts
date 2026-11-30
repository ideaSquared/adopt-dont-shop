import type { MigrationBuilder } from 'node-pg-migrate';

// backcompat: contract-approved #1762
//
// Drop the unused rescue-hosted events tables (#1762).
//
// The Events feature (adoption days, fundraisers, volunteer sessions) was
// removed from the rescue portal, gateway and this service in #1630/#1632, but
// 009 and 010 were left in place because they had shipped. Nothing reads or
// writes `rescue.events` or `rescue.event_attendees` any more, and the owner
// decided to drop them rather than revive the feature.
//
// DATA LOSS: this permanently deletes every row in both tables in every
// environment. `down` recreates the structure exactly as 009/010 left it but
// cannot bring the rows back.
//
// The attendees table goes first because it references events; the enum types
// go last because the events table uses them. Dropping a table removes its
// indexes and constraints with it.

export const up = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.dropTable('event_attendees');
  pgm.dropTable('events');
  pgm.dropType('event_status');
  pgm.dropType('event_type');
};

export const down = async (pgm: MigrationBuilder): Promise<void> => {
  // Structure only, copied from 009 and 010. Rows are not recoverable.
  pgm.createType('event_type', ['adoption', 'fundraising', 'volunteer', 'community']);
  pgm.createType('event_status', ['draft', 'published', 'in_progress', 'completed', 'cancelled']);

  pgm.createTable('events', {
    event_id: { type: 'uuid', primaryKey: true },
    rescue_id: {
      type: 'uuid',
      notNull: true,
      references: 'rescues(rescue_id)',
      onDelete: 'CASCADE',
    },
    name: { type: 'varchar(255)', notNull: true },
    description: { type: 'text', notNull: true, default: '' },
    type: { type: 'event_type', notNull: true },
    start_date: { type: 'timestamptz', notNull: true },
    end_date: { type: 'timestamptz', notNull: true },
    location: { type: 'jsonb', notNull: true, default: pgm.func("'{}'::jsonb") },
    capacity: { type: 'integer' },
    registration_required: { type: 'boolean', notNull: true, default: false },
    status: { type: 'event_status', notNull: true, default: 'draft' },
    featured_pets: { type: 'uuid[]', notNull: true, default: pgm.func("'{}'::uuid[]") },
    assigned_staff: { type: 'uuid[]', notNull: true, default: pgm.func("'{}'::uuid[]") },
    is_public: { type: 'boolean', notNull: true, default: true },
    image_url: { type: 'text' },
    current_attendance: { type: 'integer', notNull: true, default: 0 },
    created_by: { type: 'uuid' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    deleted_at: { type: 'timestamptz' },
  });

  pgm.createIndex('events', 'rescue_id', { name: 'events_rescue_id_idx' });
  pgm.createIndex('events', 'status', { name: 'events_status_idx' });
  pgm.createIndex('events', 'type', { name: 'events_type_idx' });
  pgm.createIndex('events', 'start_date', { name: 'events_start_date_idx' });
  pgm.createIndex('events', 'deleted_at', { name: 'events_deleted_at_idx' });

  pgm.createTable('event_attendees', {
    attendee_id: { type: 'uuid', primaryKey: true },
    event_id: {
      type: 'uuid',
      notNull: true,
      references: 'events(event_id)',
      onDelete: 'CASCADE',
    },
    user_id: { type: 'uuid', notNull: true },
    name: { type: 'varchar(255)', notNull: true },
    email: { type: 'varchar(255)', notNull: true },
    registered_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    checked_in: { type: 'boolean', notNull: true, default: false },
    checked_in_at: { type: 'timestamptz' },
    notes: { type: 'text' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });

  pgm.createIndex('event_attendees', 'event_id', { name: 'event_attendees_event_id_idx' });
  pgm.createIndex('event_attendees', 'user_id', { name: 'event_attendees_user_id_idx' });
  pgm.createIndex('event_attendees', ['event_id', 'user_id'], {
    name: 'event_attendees_unique_user_per_event',
    unique: true,
  });
};
