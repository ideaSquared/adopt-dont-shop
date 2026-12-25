import type { MigrationBuilder } from 'node-pg-migrate';

// Passkeys (WebAuthn credentials) and the short-lived challenges that each
// registration or login ceremony signs.
//
// passkeys holds public keys only, so a database read cannot sign anyone in.
// webauthn_challenges rows are single-use: finishing a ceremony deletes its
// row. user_id is null for a login challenge, because the user is unknown
// until they pick a passkey.

export const up = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.createTable('passkeys', {
    passkey_id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    user_id: {
      type: 'uuid',
      notNull: true,
      references: 'users(user_id)',
      onDelete: 'CASCADE',
    },
    credential_id: { type: 'text', notNull: true, unique: true },
    public_key: { type: 'bytea', notNull: true },
    counter: { type: 'bigint', notNull: true, default: 0 },
    transports: { type: 'text[]', notNull: true, default: '{}' },
    backed_up: { type: 'boolean', notNull: true, default: false },
    name: { type: 'varchar(64)', notNull: true },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    last_used_at: { type: 'timestamptz' },
  });
  pgm.createIndex('passkeys', 'user_id', { name: 'passkeys_user_id_idx' });

  pgm.createTable('webauthn_challenges', {
    challenge: { type: 'text', primaryKey: true },
    user_id: { type: 'uuid', references: 'users(user_id)', onDelete: 'CASCADE' },
    expires_at: { type: 'timestamptz', notNull: true },
  });
  pgm.createIndex('webauthn_challenges', 'expires_at', {
    name: 'webauthn_challenges_expires_at_idx',
  });
};

export const down = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.dropTable('webauthn_challenges');
  pgm.dropTable('passkeys');
};
