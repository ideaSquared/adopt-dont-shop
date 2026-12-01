import type { MigrationBuilder } from 'node-pg-migrate';

// Foster and volunteer recruitment applications (#1920, step 1 of #1761).
//
// Two changes, both default-off so nothing a current user sees changes:
//   - rescues gains one opt-in switch per kind. Every rescue starts closed;
//     SubmitRecruitmentApplication fails with FAILED_PRECONDITION until staff
//     turn the matching switch on.
//   - recruitment_applications holds the applications. user_id is a
//     cross-schema pointer to auth.users (no FK, enforced application-side).
//     `answers` is a small validated jsonb document (see recruitment-answers.ts);
//     it is personal data and is deleted by the GDPR erase for the user, and for
//     declined rows 12 months after the decision.
//
// One live application per rescue, user and kind: 'submitted' and 'approved'
// rows block a second one; 'declined' and 'withdrawn' rows do not.

const KIND_VALUES = ['foster', 'volunteer'];
const STATUS_VALUES = ['submitted', 'approved', 'declined', 'withdrawn'];

const inList = (values: string[]): string => values.map(v => `'${v}'`).join(', ');

export const up = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.addColumns('rescues', {
    accepts_foster_applications: { type: 'boolean', notNull: true, default: false },
    accepts_volunteer_applications: { type: 'boolean', notNull: true, default: false },
  });

  pgm.createTable('recruitment_applications', {
    application_id: { type: 'uuid', primaryKey: true },
    rescue_id: {
      type: 'uuid',
      notNull: true,
      references: 'rescues(rescue_id)',
      onDelete: 'CASCADE',
    },
    user_id: { type: 'uuid', notNull: true },
    kind: { type: 'varchar(16)', notNull: true },
    status: { type: 'varchar(16)', notNull: true, default: 'submitted' },
    answers: { type: 'jsonb', notNull: true },
    decided_by: { type: 'uuid' },
    decided_at: { type: 'timestamptz' },
    decision_note: { type: 'varchar(500)' },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  });

  pgm.addConstraint('recruitment_applications', 'recruitment_applications_kind_check', {
    check: `kind IN (${inList(KIND_VALUES)})`,
  });
  pgm.addConstraint('recruitment_applications', 'recruitment_applications_status_check', {
    check: `status IN (${inList(STATUS_VALUES)})`,
  });

  pgm.createIndex('recruitment_applications', ['rescue_id', 'user_id', 'kind'], {
    name: 'recruitment_applications_one_live_per_user_kind',
    unique: true,
    where: "status IN ('submitted', 'approved')",
  });
  pgm.createIndex('recruitment_applications', ['rescue_id', 'created_at'], {
    name: 'recruitment_applications_rescue_created_idx',
  });
  pgm.createIndex('recruitment_applications', 'user_id', {
    name: 'recruitment_applications_user_id_idx',
  });
  // Serves the 12-month purge of declined applications.
  pgm.createIndex('recruitment_applications', 'decided_at', {
    name: 'recruitment_applications_declined_decided_at_idx',
    where: "status = 'declined'",
  });
};

export const down = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.dropTable('recruitment_applications');
  pgm.dropColumns('rescues', ['accepts_foster_applications', 'accepts_volunteer_applications']);
};
