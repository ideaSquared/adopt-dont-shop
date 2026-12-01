import { describe, expect, it, vi } from 'vitest';

import {
  ApplicationsV1,
  PetsV1,
  type SaveDraftAnswersRequest,
  type SubmitDraftRequest,
} from '@adopt-dont-shop/proto';

import { HandlerError, type HandlerDeps } from './adapter.js';
import { makeStartDraft, makeSubmitDraft, saveDraftAnswers } from './handlers.js';
import type { PetsClient } from './pets-client.js';

function makePrincipal(
  overrides: Partial<{
    userId: string;
    permissions: string[];
    roles: string[];
    rescueId: string;
  }> = {}
) {
  return {
    userId: overrides.userId ?? 'usr-1',
    roles: overrides.roles ?? ['adopter'],
    permissions: overrides.permissions ?? ['applications.create', 'applications.update'],
    rescueId: overrides.rescueId,
  } as unknown as Parameters<typeof submitDraft>[1];
}

// The event-store helpers run SQL through the transaction client. We
// drive a scripted query mock: each handler's loadAggregate is the
// first query, then appendEvents INSERTs, then projectReadModel.
function makeDeps(eventRows: Array<unknown>): {
  deps: HandlerDeps;
  query: ReturnType<typeof vi.fn>;
} {
  const query = vi.fn();
  // First call = loadAggregate SELECT. Return the scripted event rows.
  query.mockResolvedValueOnce({ rows: eventRows });
  // Every subsequent call (INSERTs, UPSERT) resolves empty.
  query.mockResolvedValue({ rows: [] });
  const pool = { query } as unknown as HandlerDeps['pool'];
  return { deps: { pool, nats: {} } as unknown as HandlerDeps, query };
}

vi.mock('@adopt-dont-shop/events', async () => {
  const actual =
    await vi.importActual<typeof import('@adopt-dont-shop/events')>('@adopt-dont-shop/events');
  return {
    ...actual,
    withTransaction: async (
      deps: { pool: { query: ReturnType<typeof vi.fn> } },
      fn: (scope: {
        client: { query: ReturnType<typeof vi.fn> };
        publish: ReturnType<typeof vi.fn>;
      }) => Promise<unknown>
    ) => {
      const publish = vi.fn();
      const client = { query: deps.pool.query };
      const result = await fn({ client, publish });
      (deps as { _publish?: ReturnType<typeof vi.fn> })._publish = publish;
      return result;
    },
  };
});

// A pets client whose pet has no application cap — the behaviour before #1915.
const uncappedPets = {
  getPet: vi.fn().mockResolvedValue({ pet: { petId: 'pet-1', rescueId: 'rescue-1' } }),
  close: vi.fn(),
} as unknown as PetsClient;
const submitDraft = makeSubmitDraft(uncappedPets);

// A draftCreated event row for an aggregate already in 'draft' state at
// version 1.
function draftCreatedRow(aggregateId: string, adopterId = 'usr-1', rescueId = '') {
  return {
    event_type: 'draftCreated',
    version: 1,
    event_data: {
      type: 'draftCreated',
      applicationId: aggregateId,
      adopterId,
      petId: 'pet-1',
      rescueId,
      at: '2026-06-01T12:00:00.000Z',
    },
  };
}

// Event rows that fold to an `under_review` aggregate (v3): draftCreated →
// draftSubmitted → reviewStarted.
function underReviewRows(aggregateId: string, adopterId = 'usr-1', rescueId = 'rescue-1') {
  return [
    draftCreatedRow(aggregateId, adopterId, rescueId),
    {
      event_type: 'draftSubmitted',
      version: 2,
      event_data: {
        type: 'draftSubmitted',
        applicationId: aggregateId,
        at: '2026-06-02T12:00:00.000Z',
      },
    },
    {
      event_type: 'reviewStarted',
      version: 3,
      event_data: {
        type: 'reviewStarted',
        applicationId: aggregateId,
        at: '2026-06-03T12:00:00.000Z',
      },
    },
  ];
}

describe('saveDraftAnswers', () => {
  it('throws PERMISSION_DENIED without applications.update', async () => {
    const { deps } = makeDeps([]);
    await expect(
      saveDraftAnswers(deps, makePrincipal({ permissions: [] }), {
        applicationId: 'app-1',
        expectedVersion: 1,
        answersPatchJson: '{}',
      } as SaveDraftAnswersRequest)
    ).rejects.toBeInstanceOf(HandlerError);
  });

  it('throws INVALID_ARGUMENT on missing application_id', async () => {
    const { deps } = makeDeps([]);
    await expect(
      saveDraftAnswers(deps, makePrincipal(), {
        applicationId: '',
        expectedVersion: 1,
        answersPatchJson: '{}',
      } as SaveDraftAnswersRequest)
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('throws INVALID_ARGUMENT on malformed answers_patch_json', async () => {
    const { deps } = makeDeps([draftCreatedRow('app-1')]);
    await expect(
      saveDraftAnswers(deps, makePrincipal(), {
        applicationId: 'app-1',
        expectedVersion: 1,
        answersPatchJson: 'not-json',
      } as SaveDraftAnswersRequest)
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('throws INVALID_ARGUMENT when references_json is not an array', async () => {
    const { deps } = makeDeps([draftCreatedRow('app-1')]);
    await expect(
      saveDraftAnswers(deps, makePrincipal(), {
        applicationId: 'app-1',
        expectedVersion: 1,
        answersPatchJson: '{}',
        referencesJson: '{"not":"array"}',
      })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('saves an answers patch + publishes applications.draftUpdated', async () => {
    const { deps } = makeDeps([draftCreatedRow('app-1')]);
    const res = await saveDraftAnswers(deps, makePrincipal(), {
      applicationId: 'app-1',
      expectedVersion: 1,
      answersPatchJson: '{"hasYard":true}',
    } as SaveDraftAnswersRequest);
    expect(res.application?.applicationId).toBe('app-1');
    const data = JSON.parse(res.application?.answersJson ?? '') as Record<string, unknown>;
    expect(data.hasYard).toBe(true);
    const publish = (deps as { _publish?: ReturnType<typeof vi.fn> })._publish!;
    // Idempotency key is per-event (aggregate:version), not the bare
    // aggregate id — the bare id would collide across every event of the
    // same aggregate under JetStream Nats-Msg-Id de-dup. Post-command
    // version is 2 (draftCreated v1 + draftAnswersSaved v2).
    expect(publish.mock.calls[0][0]).toMatchObject({
      type: 'applications.draftUpdated',
      id: 'app-1:2',
    });
  });

  it('accepts a valid references_json array', async () => {
    const { deps } = makeDeps([draftCreatedRow('app-1')]);
    const res = await saveDraftAnswers(deps, makePrincipal(), {
      applicationId: 'app-1',
      expectedVersion: 1,
      answersPatchJson: '{}',
      referencesJson: '[{"name":"Jane","email":"j@e.com","relationship":"friend"}]',
    });
    const refs = JSON.parse(res.application?.referencesJson ?? '') as Array<Record<string, string>>;
    expect(refs[0]).toMatchObject({ name: 'Jane', email: 'j@e.com', relationship: 'friend' });
  });

  it('denies a different adopter editing another user’s draft', async () => {
    // Draft is owned by usr-1; usr-2 holds applications.update but is not
    // the owner and belongs to no rescue.
    const { deps } = makeDeps([draftCreatedRow('app-1', 'usr-1')]);
    await expect(
      saveDraftAnswers(deps, makePrincipal({ userId: 'usr-2' }), {
        applicationId: 'app-1',
        expectedVersion: 1,
        answersPatchJson: '{"hasYard":true}',
      } as SaveDraftAnswersRequest)
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  // ── ADS-1007: rescue staff must not rewrite an unsubmitted draft ──

  const rescueStaff = () =>
    makePrincipal({
      userId: 'usr-staff',
      roles: ['rescue_staff'],
      permissions: ['applications.update'],
      rescueId: 'rescue-1',
    });

  it('denies rescue staff editing an adopter’s unsubmitted draft', async () => {
    // Draft owned by usr-1 and addressed to rescue-1. Under the old OR-scope
    // the rescue-1 staff principal would have been allowed; now a `draft`
    // is owner-only.
    const { deps } = makeDeps([draftCreatedRow('app-1', 'usr-1', 'rescue-1')]);
    await expect(
      saveDraftAnswers(deps, rescueStaff(), {
        applicationId: 'app-1',
        expectedVersion: 1,
        answersPatchJson: '{"hasFencedYard":false}',
      } as SaveDraftAnswersRequest)
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('allows the owning adopter to edit their own draft', async () => {
    const { deps } = makeDeps([draftCreatedRow('app-1', 'usr-1', 'rescue-1')]);
    const res = await saveDraftAnswers(deps, makePrincipal({ userId: 'usr-1' }), {
      applicationId: 'app-1',
      expectedVersion: 1,
      answersPatchJson: '{"hasYard":true}',
    } as SaveDraftAnswersRequest);
    expect(res.application?.applicationId).toBe('app-1');
  });

  it('allows rescue staff to edit answers once the application is under_review', async () => {
    // The intended follow-up-questions path: rescue-1 staff may amend answers
    // after review has started.
    const { deps } = makeDeps(underReviewRows('app-1', 'usr-1', 'rescue-1'));
    const res = await saveDraftAnswers(deps, rescueStaff(), {
      applicationId: 'app-1',
      expectedVersion: 3,
      answersPatchJson: '{"followUp":"answered"}',
    } as SaveDraftAnswersRequest);
    expect(res.application?.applicationId).toBe('app-1');
  });

  it('denies a non-owning adopter in both draft and under_review', async () => {
    const draftDeps = makeDeps([draftCreatedRow('app-1', 'usr-1', 'rescue-1')]);
    await expect(
      saveDraftAnswers(draftDeps.deps, makePrincipal({ userId: 'usr-2' }), {
        applicationId: 'app-1',
        expectedVersion: 1,
        answersPatchJson: '{"hasYard":true}',
      } as SaveDraftAnswersRequest)
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });

    const reviewDeps = makeDeps(underReviewRows('app-1', 'usr-1', 'rescue-1'));
    await expect(
      saveDraftAnswers(reviewDeps.deps, makePrincipal({ userId: 'usr-2' }), {
        applicationId: 'app-1',
        expectedVersion: 3,
        answersPatchJson: '{"hasYard":true}',
      } as SaveDraftAnswersRequest)
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });
});

describe('makeStartDraft', () => {
  function makePetsClient(getPet: ReturnType<typeof vi.fn>): PetsClient {
    return { getPet, close: vi.fn() } as unknown as PetsClient;
  }

  it('throws PERMISSION_DENIED when the caller is not the adopter', async () => {
    const { deps } = makeDeps([]);
    const startDraft = makeStartDraft(makePetsClient(vi.fn()));
    await expect(
      startDraft(deps, makePrincipal({ userId: 'usr-1' }), { adopterId: 'usr-2', petId: 'pet-1' })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('throws INVALID_ARGUMENT on missing pet_id', async () => {
    const { deps } = makeDeps([]);
    const startDraft = makeStartDraft(makePetsClient(vi.fn()));
    await expect(
      startDraft(deps, makePrincipal(), { adopterId: 'usr-1', petId: '' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('resolves pet → rescue, creates the draft, publishes applications.draftCreated', async () => {
    const getPet = vi.fn().mockResolvedValue({ pet: { petId: 'pet-1', rescueId: 'rsc-1' } });
    const { deps } = makeDeps([]);
    const startDraft = makeStartDraft(makePetsClient(getPet));

    const res = await startDraft(deps, makePrincipal(), { adopterId: 'usr-1', petId: 'pet-1' });

    expect(res.application?.status).toBe(ApplicationsV1.ApplicationStatus.APPLICATION_STATUS_DRAFT);
    expect(res.application?.adopterId).toBe('usr-1');
    expect(res.application?.petId).toBe('pet-1');
    expect(res.application?.rescueId).toBe('rsc-1');
    expect(res.application?.applicationId).not.toBe('');

    // The pet lookup forwarded the adopter's identity as metadata.
    const metadata = getPet.mock.calls[0][1];
    expect(metadata.get('x-user-id')).toEqual(['usr-1']);

    const publish = (deps as { _publish?: ReturnType<typeof vi.fn> })._publish!;
    expect(publish.mock.calls[0][0]).toMatchObject({ type: 'applications.draftCreated' });
  });

  it("records the pet's type and breed on the new application for staff search", async () => {
    const getPet = vi.fn().mockResolvedValue({
      pet: {
        petId: 'pet-1',
        rescueId: 'rsc-1',
        type: PetsV1.PetType.PET_TYPE_DOG,
        extraJson: JSON.stringify({ breed: 'Labrador Retriever' }),
      },
    });
    const { deps, query } = makeDeps([]);
    const startDraft = makeStartDraft(makePetsClient(getPet));

    const res = await startDraft(deps, makePrincipal(), { adopterId: 'usr-1', petId: 'pet-1' });

    const stamp = query.mock.calls.find(([sql]) => /SET pet_type = \$1/.test(sql as string));
    expect(stamp?.[1]).toEqual(['dog', 'Labrador Retriever', res.application?.applicationId]);
  });

  it('maps a pets NOT_FOUND (grpc code 5) onto INVALID_ARGUMENT', async () => {
    const getPet = vi.fn().mockRejectedValue({ code: 5 });
    const { deps } = makeDeps([]);
    const startDraft = makeStartDraft(makePetsClient(getPet));
    await expect(
      startDraft(deps, makePrincipal(), { adopterId: 'usr-1', petId: 'pet-x' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('rejects a pet with no owning rescue', async () => {
    const getPet = vi.fn().mockResolvedValue({ pet: { petId: 'pet-1' } });
    const { deps } = makeDeps([]);
    const startDraft = makeStartDraft(makePetsClient(getPet));
    await expect(
      startDraft(deps, makePrincipal(), { adopterId: 'usr-1', petId: 'pet-1' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  // ADS-1167 — a second open application for the same (adopter, pet) trips
  // the applications_user_pet_unique partial index inside projectReadModel.
  // That's a duplicate, not a server error: map it to ALREADY_EXISTS (the
  // gateway maps that to HTTP 409).
  it('maps a duplicate open application to ALREADY_EXISTS', async () => {
    const getPet = vi.fn().mockResolvedValue({ pet: { petId: 'pet-1', rescueId: 'rsc-1' } });
    // The read-model INSERT (projectReadModel) raises the partial unique
    // violation; the event append succeeds first.
    const query = vi.fn().mockImplementation((sql: string) => {
      if (sql.includes('INSERT INTO applications (')) {
        return Promise.reject(
          Object.assign(new Error('dup'), {
            code: '23505',
            constraint: 'applications_user_pet_unique',
          })
        );
      }
      return Promise.resolve({ rows: [] });
    });
    const deps = { pool: { query }, nats: {} } as unknown as HandlerDeps;
    const startDraft = makeStartDraft(makePetsClient(getPet));
    await expect(
      startDraft(deps, makePrincipal(), { adopterId: 'usr-1', petId: 'pet-1' })
    ).rejects.toMatchObject({ code: 'ALREADY_EXISTS' });
  });

  it('does not mask an unrelated unique violation as ALREADY_EXISTS', async () => {
    const getPet = vi.fn().mockResolvedValue({ pet: { petId: 'pet-1', rescueId: 'rsc-1' } });
    // A 23505 on a DIFFERENT constraint must not be swallowed as a duplicate
    // open application — it propagates as INTERNAL.
    const query = vi.fn().mockImplementation((sql: string) => {
      if (sql.includes('INSERT INTO applications (')) {
        return Promise.reject(
          Object.assign(new Error('dup'), { code: '23505', constraint: 'some_other_index' })
        );
      }
      return Promise.resolve({ rows: [] });
    });
    const deps = { pool: { query }, nats: {} } as unknown as HandlerDeps;
    const startDraft = makeStartDraft(makePetsClient(getPet));
    await expect(
      startDraft(deps, makePrincipal(), { adopterId: 'usr-1', petId: 'pet-1' })
    ).rejects.not.toMatchObject({ code: 'ALREADY_EXISTS' });
  });

  // A previous POST /applications that died after StartDraft strands a draft
  // the adopter can't see or finish. Starting again for the same pet must
  // hand that draft back instead of failing on the one-open-application rule.
  it('returns the existing draft for the same adopter and pet without creating a new aggregate', async () => {
    const getPet = vi.fn().mockResolvedValue({ pet: { petId: 'pet-1', rescueId: 'rsc-1' } });
    const query = vi.fn().mockImplementation((sql: string) => {
      if (sql.includes('FROM applications') && sql.includes("status = 'draft'")) {
        return Promise.resolve({ rows: [{ application_id: 'app-stranded' }] });
      }
      if (sql.includes('FROM application_events')) {
        return Promise.resolve({ rows: [draftCreatedRow('app-stranded', 'usr-1', 'rsc-1')] });
      }
      return Promise.resolve({ rows: [] });
    });
    const deps = { pool: { query }, nats: {} } as unknown as HandlerDeps;
    const startDraft = makeStartDraft(makePetsClient(getPet));

    const res = await startDraft(deps, makePrincipal(), { adopterId: 'usr-1', petId: 'pet-1' });

    expect(res.application?.applicationId).toBe('app-stranded');
    expect(res.application?.status).toBe(ApplicationsV1.ApplicationStatus.APPLICATION_STATUS_DRAFT);
    expect(res.application?.version).toBe(1);
    const writes = query.mock.calls.filter(([sql]) => /^\s*(INSERT|UPDATE)/i.test(String(sql)));
    expect(writes).toEqual([]);
    expect((deps as { _publish?: ReturnType<typeof vi.fn> })._publish).toBeUndefined();
  });

  it('still refuses with ALREADY_EXISTS when the open application is not a draft', async () => {
    const getPet = vi.fn().mockResolvedValue({ pet: { petId: 'pet-1', rescueId: 'rsc-1' } });
    // No draft row matches (the existing application is submitted), so the
    // handler falls through to creating one and the partial unique index
    // refuses it exactly as before.
    const query = vi.fn().mockImplementation((sql: string) => {
      if (sql.includes('INSERT INTO applications (')) {
        return Promise.reject(
          Object.assign(new Error('dup'), {
            code: '23505',
            constraint: 'applications_user_pet_unique',
          })
        );
      }
      return Promise.resolve({ rows: [] });
    });
    const deps = { pool: { query }, nats: {} } as unknown as HandlerDeps;
    const startDraft = makeStartDraft(makePetsClient(getPet));

    await expect(
      startDraft(deps, makePrincipal(), { adopterId: 'usr-1', petId: 'pet-1' })
    ).rejects.toMatchObject({ code: 'ALREADY_EXISTS' });
  });
});

describe('submitDraft', () => {
  it('throws PERMISSION_DENIED without applications.update', async () => {
    const { deps } = makeDeps([]);
    await expect(
      submitDraft(deps, makePrincipal({ permissions: [] }), {
        applicationId: 'app-1',
        expectedVersion: 1,
      } as SubmitDraftRequest)
    ).rejects.toBeInstanceOf(HandlerError);
  });

  it('throws INVALID_ARGUMENT on missing application_id', async () => {
    const { deps } = makeDeps([]);
    await expect(
      submitDraft(deps, makePrincipal(), {
        applicationId: '',
        expectedVersion: 1,
      } as SubmitDraftRequest)
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('submits a draft + publishes applications.submitted', async () => {
    const { deps } = makeDeps([draftCreatedRow('app-1')]);
    const res = await submitDraft(deps, makePrincipal(), {
      applicationId: 'app-1',
      expectedVersion: 1,
    } as SubmitDraftRequest);
    expect(res.application?.status).toBe(
      ApplicationsV1.ApplicationStatus.APPLICATION_STATUS_SUBMITTED
    );
    const publish = (deps as { _publish?: ReturnType<typeof vi.fn> })._publish!;
    // Post-command version is 2 (draftCreated v1 + draftSubmitted v2).
    expect(publish.mock.calls[0][0]).toMatchObject({
      type: 'applications.submitted',
      id: 'app-1:2',
    });
  });

  // service.moderation scans the adopter's free text on applications.submitted
  // (services/moderation/src/nats/event-types.ts reads `whyAdopt`), so the
  // payload must carry it — and nothing else from the answers map.
  it('carries the adopter’s why-adopt answer for moderation, without other answers', async () => {
    const { deps } = makeDeps([
      draftCreatedRow('app-1', 'usr-1', 'rescue-1'),
      {
        event_type: 'draftAnswersSaved',
        version: 2,
        event_data: {
          type: 'draftAnswersSaved',
          applicationId: 'app-1',
          answersPatch: {
            why_adopt: 'We have always wanted a dog.',
            reference_contact: '07700 900123',
            household_members: 'Jane and the kids',
          },
          references: null,
          at: '2026-06-01T13:00:00.000Z',
        },
      },
    ]);
    await submitDraft(deps, makePrincipal(), { applicationId: 'app-1', expectedVersion: 2 });
    const publish = (deps as { _publish?: ReturnType<typeof vi.fn> })._publish!;
    expect(publish.mock.calls[0][0].payload).toEqual({
      applicationId: 'app-1',
      adopterId: 'usr-1',
      petId: 'pet-1',
      rescueId: 'rescue-1',
      submittedAt: expect.any(String),
      whyAdopt: 'We have always wanted a dog.',
    });
  });

  it('omits whyAdopt when the adopter left it unanswered', async () => {
    const { deps } = makeDeps([draftCreatedRow('app-1')]);
    await submitDraft(deps, makePrincipal(), { applicationId: 'app-1', expectedVersion: 1 });
    const publish = (deps as { _publish?: ReturnType<typeof vi.fn> })._publish!;
    expect(publish.mock.calls[0][0].payload).not.toHaveProperty('whyAdopt');
  });

  it('denies a different adopter submitting another user’s draft', async () => {
    const { deps } = makeDeps([draftCreatedRow('app-1', 'usr-1')]);
    await expect(
      submitDraft(deps, makePrincipal({ userId: 'usr-2' }), {
        applicationId: 'app-1',
        expectedVersion: 1,
      } as SubmitDraftRequest)
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  // ADS-1164 — a stale expected_version is an optimistic-concurrency
  // conflict, not a server error: it must surface as FAILED_PRECONDITION
  // (the gateway maps that to HTTP 409), not INTERNAL/500.
  it('maps a stale expected_version to FAILED_PRECONDITION', async () => {
    // Aggregate is at version 1 (draftCreated); the client expected 0.
    const { deps } = makeDeps([draftCreatedRow('app-1')]);
    await expect(
      submitDraft(deps, makePrincipal(), { applicationId: 'app-1', expectedVersion: 0 })
    ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });
  });

  // ── ADS-1225: rescue staff must not force-transition an adopter's draft ──

  it('denies rescue staff submitting an adopter’s unsubmitted draft', async () => {
    // Draft owned by usr-1 and addressed to rescue-1. Under the old
    // owner-OR-rescue scope, the rescue-1 staff principal would have been
    // allowed to force the draft → submitted transition without the
    // adopter's consent; now a `draft` is owner-only.
    const { deps } = makeDeps([draftCreatedRow('app-1', 'usr-1', 'rescue-1')]);
    await expect(
      submitDraft(
        deps,
        makePrincipal({
          userId: 'usr-staff',
          roles: ['rescue_staff'],
          permissions: ['applications.update'],
          rescueId: 'rescue-1',
        }),
        { applicationId: 'app-1', expectedVersion: 1 } as SubmitDraftRequest
      )
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('allows the owning adopter to submit their own draft addressed to a rescue', async () => {
    const { deps } = makeDeps([draftCreatedRow('app-1', 'usr-1', 'rescue-1')]);
    const res = await submitDraft(deps, makePrincipal({ userId: 'usr-1' }), {
      applicationId: 'app-1',
      expectedVersion: 1,
    } as SubmitDraftRequest);
    expect(res.application?.status).toBe(
      ApplicationsV1.ApplicationStatus.APPLICATION_STATUS_SUBMITTED
    );
  });

  it('surfaces a domain ILLEGAL_TRANSITION as INVALID_ARGUMENT (double submit)', async () => {
    // An already-submitted aggregate: draftCreated (v1) + draftSubmitted
    // (v2). Submitting again is an illegal transition.
    const { deps } = makeDeps([
      draftCreatedRow('app-1'),
      {
        event_type: 'draftSubmitted',
        version: 2,
        event_data: {
          type: 'draftSubmitted',
          applicationId: 'app-1',
          at: '2026-06-01T12:05:00.000Z',
        },
      },
    ]);
    await expect(
      submitDraft(deps, makePrincipal(), { applicationId: 'app-1', expectedVersion: 2 })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });
});

// --- Application cap (#1915) ------------------------------------------

type SlotUsage = { open_applications: number; open_invites: number };

// A scripted pool that answers the event-store load, the slot-usage count, and
// everything else with an empty result. `calls` records every SQL string in order.
// `queue` answers the waitlist-queue lookup: whether anyone is waiting for the pet, and whether
// the caller holds an open invite. Left out, nobody is waiting.
type Queue = { has_waiting: boolean; holds_invite: boolean };

function makeCapDeps(eventRows: Array<unknown>, usage: SlotUsage, queue?: Queue) {
  const query = vi.fn((sql: string, _params?: unknown[]) => {
    if (/FROM application_events/.test(sql)) {
      return Promise.resolve({ rows: eventRows });
    }
    if (/has_waiting/.test(sql)) {
      return Promise.resolve({ rows: queue === undefined ? [] : [queue] });
    }
    if (/open_applications/.test(sql)) {
      return Promise.resolve({ rows: [usage] });
    }
    return Promise.resolve({ rows: [] });
  });
  const pool = { query } as unknown as HandlerDeps['pool'];
  const sqlCalls = () => query.mock.calls.map(([sql]) => sql);
  return { deps: { pool, nats: {} } as unknown as HandlerDeps, query, sqlCalls };
}

const cappedPets = (cap: number | undefined) =>
  ({
    getPet: vi.fn().mockResolvedValue({
      pet: { petId: 'pet-1', rescueId: 'rescue-1', maxOpenApplications: cap },
    }),
    close: vi.fn(),
  }) as unknown as PetsClient;

describe('submitDraft with a pet application cap', () => {
  const request = { applicationId: 'app-1', expectedVersion: 1 } as SubmitDraftRequest;

  it('changes nothing for a pet without a cap: no lock, no counting', async () => {
    const { deps, sqlCalls } = makeCapDeps([draftCreatedRow('app-1')], {
      open_applications: 50,
      open_invites: 0,
    });

    const res = await makeSubmitDraft(cappedPets(undefined))(deps, makePrincipal(), request);

    expect(res.application?.status).toBe(
      ApplicationsV1.ApplicationStatus.APPLICATION_STATUS_SUBMITTED
    );
    expect(sqlCalls().some(sql => /pg_advisory_xact_lock/.test(sql))).toBe(false);
    expect(sqlCalls().some(sql => /open_applications/.test(sql))).toBe(false);
  });

  it('accepts a submission while an open slot remains, counting under a per-pet lock', async () => {
    const { deps, sqlCalls } = makeCapDeps([draftCreatedRow('app-1')], {
      open_applications: 1,
      open_invites: 0,
    });

    const res = await makeSubmitDraft(cappedPets(2))(deps, makePrincipal(), request);

    expect(res.application?.status).toBe(
      ApplicationsV1.ApplicationStatus.APPLICATION_STATUS_SUBMITTED
    );
    const lockIdx = sqlCalls().findIndex(sql => /pg_advisory_xact_lock/.test(sql));
    const countIdx = sqlCalls().findIndex(sql => /open_applications/.test(sql));
    const insertIdx = sqlCalls().findIndex(sql => /INSERT INTO application_events/.test(sql));
    expect(lockIdx).toBeGreaterThanOrEqual(0);
    expect(countIdx).toBeGreaterThan(lockIdx);
    expect(insertIdx).toBeGreaterThan(countIdx);
  });

  it('refuses the submission that would exceed the cap and leaves the draft untouched', async () => {
    const { deps, sqlCalls } = makeCapDeps([draftCreatedRow('app-1')], {
      open_applications: 2,
      open_invites: 0,
    });

    await expect(
      makeSubmitDraft(cappedPets(2))(deps, makePrincipal(), request)
    ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });

    expect(sqlCalls().some(sql => /INSERT INTO application_events/.test(sql))).toBe(false);
  });

  it('counts other adopters’ open invites as taken slots', async () => {
    const { deps } = makeCapDeps([draftCreatedRow('app-1')], {
      open_applications: 1,
      open_invites: 1,
    });

    await expect(
      makeSubmitDraft(cappedPets(2))(deps, makePrincipal(), request)
    ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });
  });

  it('refuses a free slot to an adopter without an invite while somebody is waiting', async () => {
    const { deps, sqlCalls } = makeCapDeps(
      [draftCreatedRow('app-1')],
      { open_applications: 1, open_invites: 0 },
      { has_waiting: true, holds_invite: false }
    );

    await expect(
      makeSubmitDraft(cappedPets(2))(deps, makePrincipal(), request)
    ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });

    expect(sqlCalls().some(sql => /INSERT INTO application_events/.test(sql))).toBe(false);
  });

  it('lets the adopter holding an open invite submit while others are waiting', async () => {
    const { deps } = makeCapDeps(
      [draftCreatedRow('app-1', 'usr-1')],
      { open_applications: 1, open_invites: 0 },
      { has_waiting: true, holds_invite: true }
    );

    const res = await makeSubmitDraft(cappedPets(2))(
      deps,
      makePrincipal({ userId: 'usr-1' }),
      request
    );

    expect(res.application?.status).toBe(
      ApplicationsV1.ApplicationStatus.APPLICATION_STATUS_SUBMITTED
    );
  });

  it('lets the adopter holding the invite use their reserved slot', async () => {
    const { deps, query } = makeCapDeps([draftCreatedRow('app-1', 'usr-1')], {
      open_applications: 1,
      open_invites: 0, // the pool's count already excludes the caller's own invite
    });

    await makeSubmitDraft(cappedPets(2))(deps, makePrincipal({ userId: 'usr-1' }), request);

    const countCall = query.mock.calls.find(([sql]) => /open_applications/.test(sql));
    // The adopter's id is passed so their own invite is not counted against them.
    expect(countCall?.[1]).toEqual(['pet-1', 'usr-1']);
  });

  it('only counts the open statuses: approved, rejected, withdrawn and draft free a slot', async () => {
    const { deps, query } = makeCapDeps([draftCreatedRow('app-1')], {
      open_applications: 0,
      open_invites: 0,
    });

    await makeSubmitDraft(cappedPets(1))(deps, makePrincipal(), request);

    const countSql = query.mock.calls
      .map(([sql]) => sql)
      .find(sql => /open_applications/.test(sql));
    expect(countSql).toMatch(
      /status IN \('submitted', 'under_review', 'home_visit_scheduled', 'home_visit_completed'\)/
    );
  });

  it('marks the adopter’s active waitlist entry converted once the application is submitted', async () => {
    const { deps, query } = makeCapDeps([draftCreatedRow('app-1', 'usr-1')], {
      open_applications: 0,
      open_invites: 0,
    });

    await makeSubmitDraft(cappedPets(1))(deps, makePrincipal(), request);

    const convert = query.mock.calls.find(([sql]) =>
      /UPDATE application_waitlist_entries SET status = 'converted'/.test(sql)
    );
    expect(convert?.[1]).toEqual(['pet-1', 'usr-1']);
  });

  it('does not touch the waitlist when the submission is refused', async () => {
    const { deps, sqlCalls } = makeCapDeps([draftCreatedRow('app-1')], {
      open_applications: 1,
      open_invites: 0,
    });

    await expect(
      makeSubmitDraft(cappedPets(1))(deps, makePrincipal(), request)
    ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });

    expect(sqlCalls().some(sql => /UPDATE application_waitlist_entries/.test(sql))).toBe(false);
  });

  it('reads the cap with the service identity, since pets hides it from adopters', async () => {
    const pets = cappedPets(undefined);
    const { deps } = makeCapDeps([draftCreatedRow('app-1')], {
      open_applications: 0,
      open_invites: 0,
    });

    await makeSubmitDraft(pets)(deps, makePrincipal(), request);

    const metadata = (pets.getPet as ReturnType<typeof vi.fn>).mock.calls[0][1];
    expect(metadata.get('x-user-id')).toEqual(['svc.applications']);
  });
});

describe('makeStartDraft with a pet application cap', () => {
  const adopterRequest = { adopterId: 'usr-1', petId: 'pet-1' };

  it('refuses to start a draft when the pet is at its cap', async () => {
    const { deps, sqlCalls } = makeCapDeps([], { open_applications: 2, open_invites: 0 });

    await expect(
      makeStartDraft(cappedPets(2))(deps, makePrincipal(), adopterRequest)
    ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });

    expect(sqlCalls().some(sql => /INSERT INTO application_events/.test(sql))).toBe(false);
  });

  it('refuses to start a draft ahead of the queue when a slot is free but somebody is waiting', async () => {
    const { deps } = makeCapDeps(
      [],
      { open_applications: 1, open_invites: 0 },
      { has_waiting: true, holds_invite: false }
    );

    await expect(
      makeStartDraft(cappedPets(2))(deps, makePrincipal(), adopterRequest)
    ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });
  });

  it('starts a draft for the adopter holding an open invite while others are waiting', async () => {
    const { deps } = makeCapDeps(
      [],
      { open_applications: 1, open_invites: 0 },
      { has_waiting: true, holds_invite: true }
    );

    const res = await makeStartDraft(cappedPets(2))(deps, makePrincipal(), adopterRequest);

    expect(res.application?.status).toBe(ApplicationsV1.ApplicationStatus.APPLICATION_STATUS_DRAFT);
  });

  it('starts a draft while a slot is free', async () => {
    const { deps } = makeCapDeps([], { open_applications: 1, open_invites: 0 });

    const res = await makeStartDraft(cappedPets(2))(deps, makePrincipal(), adopterRequest);

    expect(res.application?.status).toBe(ApplicationsV1.ApplicationStatus.APPLICATION_STATUS_DRAFT);
  });

  it('does not count or refuse anything for a pet without a cap', async () => {
    const { deps, sqlCalls } = makeCapDeps([], { open_applications: 99, open_invites: 0 });

    await makeStartDraft(cappedPets(undefined))(deps, makePrincipal(), adopterRequest);

    expect(sqlCalls().some(sql => /open_applications|has_waiting/.test(sql))).toBe(false);
  });

  it('resumes an existing draft even when the pet is now at its cap', async () => {
    const query = vi.fn((sql: string) => {
      if (/status = 'draft'/.test(sql)) {
        return Promise.resolve({ rows: [{ application_id: 'app-1' }] });
      }
      if (/FROM application_events/.test(sql)) {
        return Promise.resolve({ rows: [draftCreatedRow('app-1')] });
      }
      if (/open_applications/.test(sql)) {
        return Promise.resolve({ rows: [{ open_applications: 5, open_invites: 0 }] });
      }
      return Promise.resolve({ rows: [] });
    });
    const deps = { pool: { query }, nats: {} } as unknown as HandlerDeps;

    const res = await makeStartDraft(cappedPets(2))(deps, makePrincipal(), adopterRequest);

    expect(res.application?.applicationId).toBe('app-1');
  });
});
