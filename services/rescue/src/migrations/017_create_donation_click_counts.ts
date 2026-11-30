import type { MigrationBuilder } from 'node-pg-migrate';

// Daily counter of visitor clicks on a rescue's "Donate to this rescue" link
// (ADS-1469), shown in the rescue Analytics page.
//
// Aggregate only, by design: one row per (rescue, UTC day, source) holding a
// count. There is no per-click row and no column that could identify a
// visitor (no IP address, user id, user agent or timestamp finer than a day),
// so nothing here is personal data. The row is created by an upsert on the
// first click of the day.
//
// source mirrors DonationClickSource in rescue.proto; varchar + CHECK rather
// than a Postgres ENUM, per the db-migration skill.
// rescue_id is an intra-schema FK so counts are removed with the rescue.

const SOURCE_VALUES = ['rescue_profile', 'pet_page'];

export const up = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.createTable('donation_click_counts', {
    rescue_id: {
      type: 'uuid',
      notNull: true,
      references: 'rescues(rescue_id)',
      onDelete: 'CASCADE',
    },
    click_date: { type: 'date', notNull: true },
    source: { type: 'varchar(32)', notNull: true },
    click_count: { type: 'integer', notNull: true, default: 0 },
  });
  pgm.addConstraint('donation_click_counts', 'donation_click_counts_pkey', {
    primaryKey: ['rescue_id', 'click_date', 'source'],
  });
  pgm.addConstraint('donation_click_counts', 'donation_click_counts_source_check', {
    check: `source IN (${SOURCE_VALUES.map(v => `'${v}'`).join(', ')})`,
  });
  pgm.addConstraint('donation_click_counts', 'donation_click_counts_count_check', {
    check: 'click_count >= 0',
  });
};

export const down = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.dropTable('donation_click_counts');
};
