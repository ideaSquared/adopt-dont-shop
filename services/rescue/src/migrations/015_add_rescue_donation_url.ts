import type { MigrationBuilder } from 'node-pg-migrate';

// External donation page a rescue can publish on its profile and pet pages
// (e.g. a JustGiving or own-site donate link). Nullable: NULL means the rescue
// has no donate link and the button is not shown. The service validates the
// value as an absolute https URL before writing; the CHECK is a backstop so a
// non-https value can never be stored by any other path. The length matches
// the service's limit.

export const up = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.addColumns('rescues', {
    donation_url: { type: 'varchar(2048)' },
  });
  pgm.addConstraint('rescues', 'rescues_donation_url_https_check', {
    check: "donation_url IS NULL OR donation_url ~ '^https://[^[:space:]]+$'",
  });
};

export const down = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.dropConstraint('rescues', 'rescues_donation_url_https_check');
  pgm.dropColumns('rescues', ['donation_url']);
};
