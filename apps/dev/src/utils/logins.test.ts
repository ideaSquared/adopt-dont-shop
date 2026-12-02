import { describe, expect, it } from 'vitest';

import { findLogins } from './logins';

describe('findLogins', () => {
  it('finds every generated login in a demo kit and pairs it with the app it signs in to', () => {
    const logins = findLogins({
      rescueId: 'r1',
      adopterEmail: 'demo-a@example.com',
      adopterPassword: 'pw-a',
      rescueOwnerEmail: 'demo-o@example.com',
      rescueOwnerPassword: 'pw-o',
      adminEmail: 'demo-ad@example.com',
      adminPassword: 'pw-ad',
      moderatorEmail: 'demo-m@example.com',
      moderatorPassword: 'pw-m',
    });
    expect(logins).toEqual([
      { role: 'adopter', email: 'demo-a@example.com', password: 'pw-a', app: 'client' },
      { role: 'rescueOwner', email: 'demo-o@example.com', password: 'pw-o', app: 'rescue' },
      { role: 'admin', email: 'demo-ad@example.com', password: 'pw-ad', app: 'admin' },
      { role: 'moderator', email: 'demo-m@example.com', password: 'pw-m', app: 'admin' },
    ]);
  });

  it('treats a bare email and password as an adopter login (create-adopter)', () => {
    expect(findLogins({ userId: 'u1', email: 'demo@example.com', password: 'pw' })).toEqual([
      { role: 'adopter', email: 'demo@example.com', password: 'pw', app: 'client' },
    ]);
  });

  it("signs a rescue's owner in to the rescue app (create-rescue)", () => {
    expect(findLogins({ ownerEmail: 'o@example.com', ownerPassword: 'pw' })[0]?.app).toBe('rescue');
  });

  it('keeps a login it cannot place, without an app to sign in to', () => {
    expect(findLogins({ fosterEmail: 'f@example.com', fosterPassword: 'pw' })).toEqual([
      { role: 'foster', email: 'f@example.com', password: 'pw', app: null },
    ]);
  });

  it('ignores an email with no password beside it, and results that are not objects', () => {
    expect(findLogins({ contactEmail: 'c@example.com' })).toEqual([]);
    expect(findLogins(null)).toEqual([]);
    expect(findLogins(['adopterEmail'])).toEqual([]);
  });
});
