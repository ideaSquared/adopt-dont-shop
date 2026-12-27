import type { NatsConnection } from 'nats';
import type { Pool } from 'pg';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type HandlerDeps } from './adapter.js';
import { getLandlordConsent, updateLandlordConsent } from './landlord-consent-handlers.js';

type Principal = Parameters<typeof getLandlordConsent>[1];

function makePrincipal(
  overrides: Partial<{
    userId: string;
    roles: string[];
    permissions: string[];
    rescueId: string;
  }> = {}
): Principal {
  return {
    userId: overrides.userId ?? 'usr-1',
    roles: overrides.roles ?? ['adopter'],
    permissions: overrides.permissions ?? ['applications.read', 'applications.update'],
    ...(overrides.rescueId !== undefined ? { rescueId: overrides.rescueId } : {}),
  } as unknown as Principal;
}

const staff = (overrides: { rescueId?: string; permissions?: string[] } = {}) =>
  makePrincipal({
    userId: 'staff-1',
    roles: ['rescue_staff'],
    permissions: overrides.permissions ?? ['applications.read', 'applications.review'],
    rescueId: overrides.rescueId ?? 'rsc-1',
  });

function ownerRow(overrides: Partial<{ user_id: string; rescue_id: string; status: string }> = {}) {
  return {
    user_id: overrides.user_id ?? 'usr-1',
    rescue_id: overrides.rescue_id ?? 'rsc-1',
    status: overrides.status ?? 'submitted',
  };
}

const consentRow = (overrides: Record<string, unknown> = {}) => ({
  application_id: 'app-1',
  status: 'consent_uploaded',
  document_id: 'doc-1',
  verified_at: null,
  verified_by: null,
  updated_at: new Date('2026-07-01T10:00:00.000Z'),
  document_live: true,
  ...overrides,
});

// Scripted pool + transaction client. BEGIN / COMMIT / ROLLBACK and the event_outbox INSERT are
// withTransaction's own plumbing, not queries the handler issues.
function makeMocks() {
  const poolScript: Array<{ rows: unknown[] }> = [];
  const clientScript: Array<{ rows: unknown[] }> = [];
  const client = {
    query: vi.fn(async (sql: string, _params?: unknown[]) => {
      const op = sql.trim().split(/\s+/)[0].toUpperCase();
      if (op === 'BEGIN' || op === 'COMMIT' || op === 'ROLLBACK') {
        return { rows: [] };
      }
      if (sql.includes('event_outbox')) {
        return { rows: [] };
      }
      const next = clientScript.shift();
      if (!next) {
        throw new Error(`client.query unscripted: ${sql.slice(0, 80)}`);
      }
      return next;
    }),
    release: vi.fn(),
  };
  const pool = {
    connect: vi.fn().mockResolvedValue(client),
    query: vi.fn(async () => {
      const next = poolScript.shift();
      if (!next) {
        throw new Error('pool.query unscripted');
      }
      return next;
    }),
  };
  const natsPublish = vi.fn().mockResolvedValue({ seq: 1 });
  const nats = { publish: natsPublish, jetstream: () => ({ publish: natsPublish }) };
  const deps = { pool: pool as unknown as Pool, nats: nats as unknown as NatsConnection };
  return { deps: deps as HandlerDeps, pool, client, natsPublish, poolScript, clientScript };
}

// Statements the handler issued inside the transaction, minus the transaction plumbing.
function txnSql(client: ReturnType<typeof makeMocks>['client']): string[] {
  return client.query.mock.calls
    .map(c => c[0] as string)
    .filter(sql => !/^\s*(BEGIN|COMMIT|ROLLBACK)/i.test(sql) && !sql.includes('event_outbox'));
}

// Audit events staged in the outbox, in order.
function stagedEvents(client: ReturnType<typeof makeMocks>['client']): unknown[] {
  return client.query.mock.calls
    .filter(c => (c[0] as string).includes('event_outbox'))
    .map(c => c[1]);
}

let mocks: ReturnType<typeof makeMocks>;
beforeEach(() => {
  mocks = makeMocks();
});
afterEach(() => vi.resetAllMocks());

describe('getLandlordConsent', () => {
  it('reports not_requested when the application has no consent record', async () => {
    mocks.poolScript.push({ rows: [ownerRow()] }, { rows: [] });

    const res = await getLandlordConsent(mocks.deps, makePrincipal(), { applicationId: 'app-1' });

    expect(res.consent).toEqual({
      applicationId: 'app-1',
      status: 'not_requested',
      updatedAt: '',
    });
  });

  it('returns the record, with the document pointer, to the owning adopter', async () => {
    mocks.poolScript.push({ rows: [ownerRow()] }, { rows: [consentRow()] });

    const res = await getLandlordConsent(mocks.deps, makePrincipal(), { applicationId: 'app-1' });

    expect(res.consent).toEqual({
      applicationId: 'app-1',
      status: 'consent_uploaded',
      documentId: 'doc-1',
      updatedAt: '2026-07-01T10:00:00.000Z',
    });
  });

  it('returns the record to staff of the application rescue', async () => {
    mocks.poolScript.push({ rows: [ownerRow()] }, { rows: [consentRow()] });

    const res = await getLandlordConsent(mocks.deps, staff(), { applicationId: 'app-1' });

    expect(res.consent?.status).toBe('consent_uploaded');
  });

  it('tells the adopter when consent was verified, and staff also who verified it', async () => {
    const verified = consentRow({
      status: 'verified',
      verified_at: new Date('2026-07-02T10:00:00.000Z'),
      verified_by: 'staff-1',
    });
    mocks.poolScript.push({ rows: [ownerRow()] }, { rows: [verified] });
    mocks.poolScript.push({ rows: [ownerRow()] }, { rows: [verified] });

    const forAdopter = await getLandlordConsent(mocks.deps, makePrincipal(), {
      applicationId: 'app-1',
    });
    const forStaff = await getLandlordConsent(mocks.deps, staff(), { applicationId: 'app-1' });

    expect(forAdopter.consent?.verifiedAt).toBe('2026-07-02T10:00:00.000Z');
    expect(forAdopter.consent).not.toHaveProperty('verifiedBy');
    expect(forStaff.consent?.verifiedBy).toBe('staff-1');
  });

  it('leaves the verifier out when the adopter re-sends the document on file', async () => {
    mocks.poolScript.push({ rows: [ownerRow()] });
    mocks.clientScript.push(
      {
        rows: [
          consentRow({
            status: 'verified',
            verified_at: new Date('2026-07-02T10:00:00.000Z'),
            verified_by: 'staff-1',
          }),
        ],
      },
      { rows: [{}] }
    );

    const res = await updateLandlordConsent(mocks.deps, makePrincipal(), {
      applicationId: 'app-1',
      status: 'consent_uploaded',
      documentId: 'doc-1',
    });

    expect(res.consent?.status).toBe('verified');
    expect(res.consent).not.toHaveProperty('verifiedBy');
  });

  it('does not report a document that has since been removed', async () => {
    mocks.poolScript.push({ rows: [ownerRow()] }, { rows: [consentRow({ document_id: null })] });

    const res = await getLandlordConsent(mocks.deps, makePrincipal(), { applicationId: 'app-1' });

    expect(res.consent?.documentId).toBeUndefined();
    const sql = mocks.pool.query.mock.calls[1] as unknown as [string];
    expect(sql[0]).toMatch(/deleted_at IS NULL/);
  });

  it('denies an adopter who does not own the application', async () => {
    mocks.poolScript.push({ rows: [ownerRow({ user_id: 'someone-else' })] });

    await expect(
      getLandlordConsent(mocks.deps, makePrincipal(), { applicationId: 'app-1' })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(mocks.pool.query).toHaveBeenCalledTimes(1);
  });

  it('denies staff of a different rescue', async () => {
    mocks.poolScript.push({ rows: [ownerRow({ rescue_id: 'rsc-9' })] });

    await expect(
      getLandlordConsent(mocks.deps, staff({ rescueId: 'rsc-1' }), { applicationId: 'app-1' })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('keeps a draft application private from its rescue staff', async () => {
    mocks.poolScript.push({ rows: [ownerRow({ status: 'draft' })] });

    await expect(
      getLandlordConsent(mocks.deps, staff(), { applicationId: 'app-1' })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('throws NOT_FOUND when the application does not exist', async () => {
    mocks.poolScript.push({ rows: [] });

    await expect(
      getLandlordConsent(mocks.deps, makePrincipal(), { applicationId: 'missing' })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('throws INVALID_ARGUMENT when application_id is empty', async () => {
    await expect(
      getLandlordConsent(mocks.deps, makePrincipal(), { applicationId: '' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect(mocks.pool.query).not.toHaveBeenCalled();
  });
});

describe('updateLandlordConsent', () => {
  const upsertRow = (overrides: Record<string, unknown> = {}) =>
    consentRow({ status: 'letter_generated', document_id: null, ...overrides });

  describe('the owning adopter', () => {
    it('marks the letter as generated and audits the change on commit', async () => {
      mocks.poolScript.push({ rows: [ownerRow()] });
      mocks.clientScript.push({ rows: [] }, { rows: [upsertRow()] });

      const res = await updateLandlordConsent(mocks.deps, makePrincipal(), {
        applicationId: 'app-1',
        status: 'letter_generated',
      });

      expect(res.consent?.status).toBe('letter_generated');
      const events = stagedEvents(mocks.client);
      expect(events).toHaveLength(1);
      const serialised = JSON.stringify(events[0]);
      expect(serialised).toContain('applications.actionTaken');
      expect(serialised).toContain('application_landlord_consent');
      expect(serialised).toContain('letter_generated');
    });

    it('records the uploaded consent document once it belongs to this application', async () => {
      mocks.poolScript.push({ rows: [ownerRow()] });
      mocks.clientScript.push(
        { rows: [consentRow({ status: 'letter_generated', document_id: null })] },
        { rows: [{ '?column?': 1 }] },
        { rows: [consentRow()] }
      );

      const res = await updateLandlordConsent(mocks.deps, makePrincipal(), {
        applicationId: 'app-1',
        status: 'consent_uploaded',
        documentId: 'doc-1',
      });

      expect(res.consent).toMatchObject({ status: 'consent_uploaded', documentId: 'doc-1' });
      const docCheck = txnSql(mocks.client)[1];
      expect(docCheck).toMatch(/application_id = \$2/);
      expect(docCheck).toMatch(/type = \$3/);
      expect(mocks.client.query).toHaveBeenCalledWith(
        expect.stringContaining('FROM application_documents'),
        ['doc-1', 'app-1', 'landlord_consent']
      );
      expect(stagedEvents(mocks.client)).toHaveLength(1);
    });

    it('can start a draft application with the letter step', async () => {
      mocks.poolScript.push({ rows: [ownerRow({ status: 'draft' })] });
      mocks.clientScript.push({ rows: [] }, { rows: [upsertRow()] });

      const res = await updateLandlordConsent(mocks.deps, makePrincipal(), {
        applicationId: 'app-1',
        status: 'letter_generated',
      });

      expect(res.consent?.status).toBe('letter_generated');
    });

    it('rejects a document that is not a live landlord consent document of this application', async () => {
      mocks.poolScript.push({ rows: [ownerRow()] });
      mocks.clientScript.push({ rows: [] }, { rows: [] });

      await expect(
        updateLandlordConsent(mocks.deps, makePrincipal(), {
          applicationId: 'app-1',
          status: 'consent_uploaded',
          documentId: 'doc-of-another-application',
        })
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      expect(stagedEvents(mocks.client)).toHaveLength(0);
      expect(
        txnSql(mocks.client).some(sql => /INSERT INTO application_landlord_consents/.test(sql))
      ).toBe(false);
    });

    it('requires a document for consent_uploaded', async () => {
      await expect(
        updateLandlordConsent(mocks.deps, makePrincipal(), {
          applicationId: 'app-1',
          status: 'consent_uploaded',
        })
      ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    });

    it('refuses a document id on any other status', async () => {
      await expect(
        updateLandlordConsent(mocks.deps, makePrincipal(), {
          applicationId: 'app-1',
          status: 'letter_generated',
          documentId: 'doc-1',
        })
      ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    });

    it('cannot mark their own consent verified', async () => {
      mocks.poolScript.push({ rows: [ownerRow()] });

      await expect(
        updateLandlordConsent(mocks.deps, makePrincipal(), {
          applicationId: 'app-1',
          status: 'verified',
        })
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
      expect(mocks.pool.connect).not.toHaveBeenCalled();
    });

    it('cannot go back to letter_generated once consent is uploaded', async () => {
      mocks.poolScript.push({ rows: [ownerRow()] });
      mocks.clientScript.push({ rows: [consentRow()] });

      await expect(
        updateLandlordConsent(mocks.deps, makePrincipal(), {
          applicationId: 'app-1',
          status: 'letter_generated',
        })
      ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });
      expect(stagedEvents(mocks.client)).toHaveLength(0);
    });

    it('is idempotent: repeating the same step changes and audits nothing', async () => {
      mocks.poolScript.push({ rows: [ownerRow()] });
      mocks.clientScript.push({ rows: [upsertRow()] });

      const res = await updateLandlordConsent(mocks.deps, makePrincipal(), {
        applicationId: 'app-1',
        status: 'letter_generated',
      });

      expect(res.consent?.status).toBe('letter_generated');
      expect(stagedEvents(mocks.client)).toHaveLength(0);
      expect(txnSql(mocks.client)).toHaveLength(1);
    });

    it('does not undo a verification by re-sending the same document', async () => {
      mocks.poolScript.push({ rows: [ownerRow()] });
      mocks.clientScript.push(
        {
          rows: [
            consentRow({ status: 'verified', verified_at: new Date(), verified_by: 'staff-1' }),
          ],
        },
        { rows: [{ '?column?': 1 }] }
      );

      const res = await updateLandlordConsent(mocks.deps, makePrincipal(), {
        applicationId: 'app-1',
        status: 'consent_uploaded',
        documentId: 'doc-1',
      });

      expect(res.consent?.status).toBe('verified');
      expect(stagedEvents(mocks.client)).toHaveLength(0);
    });

    it('replaces a verified document with a new one, which then needs verifying again', async () => {
      mocks.poolScript.push({ rows: [ownerRow()] });
      mocks.clientScript.push(
        {
          rows: [
            consentRow({ status: 'verified', verified_at: new Date(), verified_by: 'staff-1' }),
          ],
        },
        { rows: [{ '?column?': 1 }] },
        { rows: [consentRow({ document_id: 'doc-2' })] }
      );

      const res = await updateLandlordConsent(mocks.deps, makePrincipal(), {
        applicationId: 'app-1',
        status: 'consent_uploaded',
        documentId: 'doc-2',
      });

      expect(res.consent).toMatchObject({ status: 'consent_uploaded', documentId: 'doc-2' });
      expect(res.consent?.verifiedAt).toBeUndefined();
      expect(stagedEvents(mocks.client)).toHaveLength(1);
    });

    it("denies another adopter's application", async () => {
      mocks.poolScript.push({ rows: [ownerRow({ user_id: 'someone-else' })] });

      await expect(
        updateLandlordConsent(mocks.deps, makePrincipal(), {
          applicationId: 'app-1',
          status: 'letter_generated',
        })
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
      expect(mocks.pool.connect).not.toHaveBeenCalled();
    });
  });

  describe('rescue staff', () => {
    it('verifies an uploaded consent document and audits it as a verification', async () => {
      mocks.poolScript.push({ rows: [ownerRow()] });
      mocks.clientScript.push(
        { rows: [consentRow()] },
        {
          rows: [
            consentRow({
              status: 'verified',
              verified_at: new Date('2026-07-02T09:00:00.000Z'),
              verified_by: 'staff-1',
            }),
          ],
        }
      );

      const res = await updateLandlordConsent(mocks.deps, staff(), {
        applicationId: 'app-1',
        status: 'verified',
      });

      expect(res.consent).toMatchObject({
        status: 'verified',
        verifiedBy: 'staff-1',
        verifiedAt: '2026-07-02T09:00:00.000Z',
      });
      const events = stagedEvents(mocks.client);
      expect(events).toHaveLength(1);
      expect(JSON.stringify(events[0])).toContain('landlord_consent.verify.');
    });

    it('cannot verify before a document is uploaded', async () => {
      mocks.poolScript.push({ rows: [ownerRow()] });
      mocks.clientScript.push({
        rows: [consentRow({ status: 'letter_generated', document_id: null })],
      });

      await expect(
        updateLandlordConsent(mocks.deps, staff(), { applicationId: 'app-1', status: 'verified' })
      ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });
    });

    it('cannot verify a document that has been removed', async () => {
      mocks.poolScript.push({ rows: [ownerRow()] });
      mocks.clientScript.push({ rows: [consentRow({ document_live: false })] });

      await expect(
        updateLandlordConsent(mocks.deps, staff(), { applicationId: 'app-1', status: 'verified' })
      ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });
    });

    it('cannot verify when no record exists yet', async () => {
      mocks.poolScript.push({ rows: [ownerRow()] });
      mocks.clientScript.push({ rows: [] });

      await expect(
        updateLandlordConsent(mocks.deps, staff(), { applicationId: 'app-1', status: 'verified' })
      ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });
    });

    it('cannot set the adopter-owned steps', async () => {
      mocks.poolScript.push({ rows: [ownerRow()] });

      await expect(
        updateLandlordConsent(mocks.deps, staff(), {
          applicationId: 'app-1',
          status: 'letter_generated',
        })
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    });

    it('needs applications.review', async () => {
      mocks.poolScript.push({ rows: [ownerRow()] });

      await expect(
        updateLandlordConsent(mocks.deps, staff({ permissions: ['applications.read'] }), {
          applicationId: 'app-1',
          status: 'verified',
        })
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    });

    it('cannot verify for a different rescue', async () => {
      mocks.poolScript.push({ rows: [ownerRow({ rescue_id: 'rsc-9' })] });

      await expect(
        updateLandlordConsent(mocks.deps, staff({ rescueId: 'rsc-1' }), {
          applicationId: 'app-1',
          status: 'verified',
        })
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    });

    it('cannot act on a draft application', async () => {
      mocks.poolScript.push({ rows: [ownerRow({ status: 'draft' })] });

      await expect(
        updateLandlordConsent(mocks.deps, staff(), { applicationId: 'app-1', status: 'verified' })
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    });
  });

  it('rejects a status that is not settable', async () => {
    await expect(
      updateLandlordConsent(mocks.deps, makePrincipal(), {
        applicationId: 'app-1',
        status: 'not_requested',
      })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('throws NOT_FOUND when the application does not exist', async () => {
    mocks.poolScript.push({ rows: [] });

    await expect(
      updateLandlordConsent(mocks.deps, makePrincipal(), {
        applicationId: 'missing',
        status: 'letter_generated',
      })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('stages no audit event when the write fails', async () => {
    mocks.poolScript.push({ rows: [ownerRow()] });
    mocks.client.query.mockImplementationOnce(async () => ({ rows: [] })); // BEGIN
    mocks.client.query.mockImplementationOnce(async () => {
      throw new Error('boom');
    });

    await expect(
      updateLandlordConsent(mocks.deps, makePrincipal(), {
        applicationId: 'app-1',
        status: 'letter_generated',
      })
    ).rejects.toThrow('boom');
    expect(stagedEvents(mocks.client)).toHaveLength(0);
  });
});
