import type { MigrationBuilder } from 'node-pg-migrate';

// Placement request broadcast (#1925, step 6 of #1761).
//
// foster_requests: staff ask "who can take this animal?". species, size and needed_by are the
// criteria copied from the pet when the request was sent, so later edits to the pet do not change
// who was asked. pet_id and created_by are cross-schema pointers (pets.pets, auth.users) with no
// FK, enforced application-side; created_by is nulled when the staff member is erased.
//
// foster_request_recipients: who the request went to. This is what the per-foster daily limit
// counts and what gates who may answer.
//
// foster_request_responses: one answer per recipient (can_take / cannot, optional note). The FK to
// recipients means only a recipient can have a row. The note is personal data, so recipients and
// responses are deleted by the GDPR erase.

const STATUS_VALUES = ['open', 'filled', 'cancelled'];
const ANSWER_VALUES = ['can_take', 'cannot'];

const inList = (values: string[]): string => values.map(v => `'${v}'`).join(', ');

export const up = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.createTable('foster_requests', {
    request_id: { type: 'uuid', primaryKey: true },
    rescue_id: {
      type: 'uuid',
      notNull: true,
      references: 'rescues(rescue_id)',
      onDelete: 'CASCADE',
    },
    pet_id: { type: 'uuid', notNull: true },
    message: { type: 'varchar(1000)', notNull: true },
    species: { type: 'varchar(32)', notNull: true },
    size: { type: 'varchar(32)', notNull: true },
    needed_by: { type: 'date', notNull: true },
    status: { type: 'varchar(16)', notNull: true, default: 'open' },
    created_by: { type: 'uuid' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    closed_at: { type: 'timestamptz' },
  });
  pgm.addConstraint('foster_requests', 'foster_requests_status_check', {
    check: `status IN (${inList(STATUS_VALUES)})`,
  });
  // Serves the per-rescue daily limit and the staff list (newest first).
  pgm.createIndex('foster_requests', ['rescue_id', { name: 'created_at', sort: 'DESC' }], {
    name: 'foster_requests_rescue_created_idx',
  });

  pgm.createTable('foster_request_recipients', {
    request_id: {
      type: 'uuid',
      notNull: true,
      references: 'foster_requests(request_id)',
      onDelete: 'CASCADE',
    },
    user_id: { type: 'uuid', notNull: true },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.addConstraint('foster_request_recipients', 'foster_request_recipients_pkey', {
    primaryKey: ['request_id', 'user_id'],
  });
  // Serves the per-foster daily limit and the GDPR erase.
  pgm.createIndex('foster_request_recipients', ['user_id', 'created_at'], {
    name: 'foster_request_recipients_user_created_idx',
  });

  pgm.createTable('foster_request_responses', {
    request_id: { type: 'uuid', notNull: true },
    user_id: { type: 'uuid', notNull: true },
    answer: { type: 'varchar(16)', notNull: true },
    note: { type: 'varchar(500)' },
    responded_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });
  pgm.addConstraint('foster_request_responses', 'foster_request_responses_pkey', {
    primaryKey: ['request_id', 'user_id'],
  });
  pgm.addConstraint('foster_request_responses', 'foster_request_responses_recipient_fkey', {
    foreignKeys: {
      columns: ['request_id', 'user_id'],
      references: 'foster_request_recipients(request_id, user_id)',
      onDelete: 'CASCADE',
    },
  });
  pgm.addConstraint('foster_request_responses', 'foster_request_responses_answer_check', {
    check: `answer IN (${inList(ANSWER_VALUES)})`,
  });
};

export const down = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.dropTable('foster_request_responses');
  pgm.dropTable('foster_request_recipients');
  pgm.dropTable('foster_requests');
};
