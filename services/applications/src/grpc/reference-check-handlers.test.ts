import { describe, expect, it, vi } from 'vitest';

import { HandlerError, type HandlerDeps } from './adapter.js';
import {
  findStoredReference,
  FORM_REFERENCE_ID,
  updateReferenceCheck,
  type ApplicationRow,
} from './reference-check-handlers.js';

function makePrincipal(
  overrides: Partial<{
    userId: string;
    roles: string[];
    permissions: string[];
    rescueId: string;
  }> = {}
) {
  return {
    userId: overrides.userId ?? 'staff-1',
    roles: overrides.roles ?? ['rescue_staff'],
    permissions: overrides.permissions ?? ['applications.review'],
    rescueId: overrides.rescueId ?? 'rsc-1',
  } as unknown as Parameters<typeof updateReferenceCheck>[1];
}

function makeDeps(): { deps: HandlerDeps; query: ReturnType<typeof vi.fn> } {
  const query = vi.fn();
  const pool = { query } as unknown as HandlerDeps['pool'];
  return { deps: { pool, nats: {} } as unknown as HandlerDeps, query };
}

const applicationRow = {
  rescue_id: 'rsc-1',
  status: 'submitted',
  documents: {
    references: [
      { name: 'Ada Lovelace', email: 'ada@example.com', relationship: 'friend' },
      { name: 'Grace Hopper', email: 'grace@example.com', relationship: 'colleague' },
    ],
  },
};

const checkRow = {
  reference_id: 'ref-0',
  application_id: 'app-1',
  name: 'Ada Lovelace',
  email: 'ada@example.com',
  relationship: 'friend',
  status: 'contacted',
  notes: 'left a voicemail',
  contacted_at: new Date('2026-06-05T10:00:00.000Z'),
  contacted_by: 'staff-1',
};

describe('updateReferenceCheck', () => {
  it('throws INVALID_ARGUMENT when application_id is empty', async () => {
    const { deps, query } = makeDeps();
    await expect(
      updateReferenceCheck(deps, makePrincipal(), { applicationId: '', referenceId: 'ref-0' })
    ).rejects.toBeInstanceOf(HandlerError);
    expect(query).not.toHaveBeenCalled();
  });

  it('throws INVALID_ARGUMENT when reference_id is empty', async () => {
    const { deps, query } = makeDeps();
    await expect(
      updateReferenceCheck(deps, makePrincipal(), { applicationId: 'app-1', referenceId: '' })
    ).rejects.toBeInstanceOf(HandlerError);
    expect(query).not.toHaveBeenCalled();
  });

  it('throws INVALID_ARGUMENT on an unrecognised status', async () => {
    const { deps, query } = makeDeps();
    await expect(
      updateReferenceCheck(deps, makePrincipal(), {
        applicationId: 'app-1',
        referenceId: 'ref-0',
        status: 'bogus',
      })
    ).rejects.toBeInstanceOf(HandlerError);
    expect(query).not.toHaveBeenCalled();
  });

  it('throws NOT_FOUND when the application does not exist', async () => {
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({ rows: [] });
    await expect(
      updateReferenceCheck(deps, makePrincipal(), {
        applicationId: 'missing',
        referenceId: 'ref-0',
      })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('denies rescue staff of a different rescue', async () => {
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({ rows: [applicationRow] });
    await expect(
      updateReferenceCheck(deps, makePrincipal({ rescueId: 'rsc-9' }), {
        applicationId: 'app-1',
        referenceId: 'ref-0',
      })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('seeds name/email/relationship from the stored references list on first touch', async () => {
    const { deps, query } = makeDeps();
    query
      .mockResolvedValueOnce({ rows: [applicationRow] })
      .mockResolvedValueOnce({ rows: [checkRow] });

    const res = await updateReferenceCheck(deps, makePrincipal(), {
      applicationId: 'app-1',
      referenceId: 'ref-0',
      status: 'contacted',
      notes: 'left a voicemail',
    });

    const [upsertSql, upsertParams] = query.mock.calls[1];
    expect(upsertSql).toContain('INSERT INTO application_reference_checks');
    expect(upsertParams).toEqual([
      'app-1',
      'ref-0',
      'Ada Lovelace',
      'ada@example.com',
      'friend',
      'contacted',
      'left a voicemail',
      null,
      'staff-1',
    ]);
    expect(res.reference).toEqual({
      referenceId: 'ref-0',
      applicationId: 'app-1',
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      relationship: 'friend',
      status: 'contacted',
      notes: 'left a voicemail',
      contactedAt: '2026-06-05T10:00:00.000Z',
      contactedBy: 'staff-1',
    });
  });

  it('falls back to empty name/email/relationship for an unmatched reference id', async () => {
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({ rows: [applicationRow] }).mockResolvedValueOnce({
      rows: [{ ...checkRow, reference_id: 'ref-9', name: '', email: '', relationship: '' }],
    });

    await updateReferenceCheck(deps, makePrincipal(), {
      applicationId: 'app-1',
      referenceId: 'ref-9',
      status: 'pending',
    });

    const [, upsertParams] = query.mock.calls[1];
    expect(upsertParams.slice(2, 5)).toEqual(['', '', '']);
  });

  // ADS-1272 (defence-in-depth): reference checks are a post-submission staff
  // action — even staff of the owning rescue must not seed/update one while the
  // application is still a private draft.
  it('denies updating a reference check on a draft application', async () => {
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({ rows: [{ ...applicationRow, status: 'draft' }] });
    await expect(
      updateReferenceCheck(deps, makePrincipal(), {
        applicationId: 'app-1',
        referenceId: 'ref-0',
        status: 'contacted',
      })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    // Never reaches the upsert.
    expect(query).toHaveBeenCalledTimes(1);
  });
});

// The adopter form posts { petId, answers, referencesConsented } and the gateway stores that body
// whole as the application's answers, so the form answers sit one level down.
describe('findStoredReference', () => {
  const formApplication = (
    contact: unknown,
    overrides: Record<string, unknown> = {},
    references: NonNullable<ApplicationRow['documents']>['references'] = []
  ): ApplicationRow => ({
    rescue_id: 'rsc-1',
    status: 'submitted',
    documents: {
      answers: {
        petId: 'pet-1',
        answers: {
          reference_name: 'Sam Referee',
          reference_contact: contact,
          reference_relationship: 'Neighbour',
        },
        referencesConsented: true,
        ...overrides,
      },
      references,
    },
  });

  it('reads the reference the adopter named in the form', () => {
    expect(findStoredReference(formApplication(' sam@example.com '), FORM_REFERENCE_ID)).toEqual({
      name: 'Sam Referee',
      email: 'sam@example.com',
      relationship: 'Neighbour',
    });
  });

  it.each([
    ['a phone number', '07700 900123'],
    ['nothing', ''],
    ['no answer', undefined],
    ['a value that is not text', { email: 'sam@example.com' }],
    ['two addresses', 'sam@example.com, kim@example.com'],
    ['two addresses with a space', 'sam@example.com kim@example.com'],
    ['an address and a phone number', 'sam@example.com or 07700 900123'],
    ['an address inside a sentence', 'email sam@example.com'],
    ['a display name', 'Sam <sam@example.com>'],
    ['an address with no domain ending', 'sam@example'],
    ['a line break before a second address', 'sam@example.com\nkim@example.com'],
  ])('gives no email address for %s', (_name, contact) => {
    expect(findStoredReference(formApplication(contact), FORM_REFERENCE_ID)).toEqual({
      name: 'Sam Referee',
      email: '',
      relationship: 'Neighbour',
    });
  });

  it.each([[false], [undefined], ['true']])(
    'gives no email address when the adopter did not confirm the reference agreed (%s)',
    referencesConsented => {
      expect(
        findStoredReference(
          formApplication('sam@example.com', { referencesConsented }),
          FORM_REFERENCE_ID
        )
      ).toMatchObject({ email: '' });
    }
  );

  it('never answers to a ref-<index> id, which belongs to the references list', () => {
    expect(findStoredReference(formApplication('sam@example.com'), 'ref-0')).toBeUndefined();
  });

  it('leaves an application that has a references list as it was', () => {
    const application = formApplication('sam@example.com', {}, [
      { name: 'Ada Lovelace', email: 'ada@example.com', relationship: 'friend' },
    ]);

    expect(findStoredReference(application, 'ref-0')).toMatchObject({ email: 'ada@example.com' });
    expect(findStoredReference(application, 'ref-1')).toBeUndefined();
    expect(findStoredReference(application, FORM_REFERENCE_ID)).toBeUndefined();
  });

  it.each([
    ['no documents', null],
    ['no answers', { references: [] }],
    ['an erased application', { answers: {}, references: [] }],
    ['a form with the reference questions left empty', { answers: { answers: { a: 1 } } }],
  ])('finds no form reference with %s', (_name, documents) => {
    expect(
      findStoredReference({ rescue_id: 'rsc-1', status: 'submitted', documents }, FORM_REFERENCE_ID)
    ).toBeUndefined();
  });
});
