import type { MigrationBuilder } from 'node-pg-migrate';

// ADS-1465: two-stage applications. A question is either answered at the
// short "enquiry" stage or held back for the "full" stage once a staffer
// shortlists the adopter. Defaulting every row to 'full' keeps today's
// single-stage behaviour: a rescue that never sets 'enquiry' on anything
// still shows the whole form up front.
//
// varchar + CHECK rather than a Postgres ENUM, per the db-migration skill.

const STAGE_VALUES = ['enquiry', 'full'];

export const up = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.addColumns('application_questions', {
    stage: { type: 'varchar(16)', notNull: true, default: 'full' },
  });
  pgm.addConstraint('application_questions', 'application_questions_stage_check', {
    check: `stage IN (${STAGE_VALUES.map(v => `'${v}'`).join(', ')})`,
  });
  pgm.createIndex('application_questions', 'stage', {
    name: 'application_questions_stage_idx',
  });
};

export const down = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.dropIndex('application_questions', 'stage', {
    name: 'application_questions_stage_idx',
  });
  pgm.dropConstraint('application_questions', 'application_questions_stage_check');
  pgm.dropColumns('application_questions', ['stage']);
};
