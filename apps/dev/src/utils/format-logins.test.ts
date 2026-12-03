import { describe, expect, it } from 'vitest';

import { formatLogins } from './format-logins';

describe('formatLogins', () => {
  it('writes one line per login with its role, app, email and password', () => {
    expect(
      formatLogins([
        {
          role: 'adopter',
          email: 'demo-adopter@example.com',
          password: 'pw-adopter',
          app: 'client',
        },
        {
          role: 'rescueOwner',
          email: 'demo-owner@example.com',
          password: 'pw-owner',
          app: 'rescue',
        },
      ])
    ).toBe(
      [
        'Adopter (client app): demo-adopter@example.com / pw-adopter',
        'Rescue owner (rescue app): demo-owner@example.com / pw-owner',
      ].join('\n')
    );
  });

  it('leaves out the app for a login that signs in to no known app', () => {
    expect(
      formatLogins([
        { role: 'volunteer', email: 'demo-v@example.com', password: 'pw-v', app: null },
      ])
    ).toBe('Volunteer: demo-v@example.com / pw-v');
  });
});
