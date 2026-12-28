import rateLimit from '@fastify/rate-limit';
import { status as grpcStatus } from '@grpc/grpc-js';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApplicationsV1, PetsV1 } from '@adopt-dont-shop/proto';

import type { ApplicationsClient } from '../grpc-clients/applications-client.js';
import type { AuthClient } from '../grpc-clients/auth-client.js';
import type { PetsClient } from '../grpc-clients/pets-client.js';
import type { RescueClient } from '../grpc-clients/rescue-client.js';

import { registerApplicationsRoutes } from './applications.js';

// A minimally-complete Application proto so the response toJSON encoders
// (which throw on an undefined enum) don't blow up.
const APP = {
  applicationId: 'app-1',
  adopterId: 'usr-1',
  petId: 'pet-1',
  rescueId: 'rsc-1',
  status: ApplicationsV1.ApplicationStatus.APPLICATION_STATUS_DRAFT,
  answersJson: '{}',
  referencesJson: '[]',
  version: 1,
  createdAt: '2026-06-01T00:00:00.000Z',
  updatedAt: '2026-06-01T00:00:00.000Z',
};

function makeClient(): {
  client: ApplicationsClient;
  mocks: Record<string, ReturnType<typeof vi.fn>>;
} {
  const mocks: Record<string, ReturnType<typeof vi.fn>> = {};
  for (const m of [
    'startDraft',
    'saveDraftAnswers',
    'submitDraft',
    'startReview',
    'scheduleHomeVisit',
    'completeHomeVisit',
    'approve',
    'reject',
    'withdraw',
    'markAdopted',
    'get',
    'list',
    'getStats',
    'getApplicationDefaults',
    'updateApplicationDefaults',
    'getApplicationDraft',
    'saveApplicationDraft',
    'deleteApplicationDraft',
    'listHomeVisits',
    'listMyHomeVisits',
    'updateHomeVisit',
    'getApplicationPreferences',
    'updateApplicationPreferences',
    'updateReferenceCheck',
    'sendReferenceRequest',
    'listReferenceChecks',
    'addTimelineNote',
    'listTimelineNotes',
    'getCheckInSettings',
    'updateCheckInSettings',
    'listMyPendingCheckIns',
    'respondToCheckIn',
    'listCheckIns',
    'getLandlordConsent',
    'updateLandlordConsent',
    'createVisitSlot',
    'listVisitSlots',
    'deleteVisitSlot',
    'listAvailableVisitSlots',
    'bookVisitSlot',
    'rescheduleVisitBooking',
    'cancelVisitBooking',
  ]) {
    mocks[m] = vi.fn();
  }
  const client = { ...mocks, close: vi.fn() } as unknown as ApplicationsClient;
  return { client, mocks };
}

async function makeApp(client: ApplicationsClient): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  await registerApplicationsRoutes(app, { client });
  return app;
}

const ADOPTER = {
  'x-user-id': 'usr-1',
  'x-user-roles': 'adopter',
  'x-user-permissions': 'applications.read,applications.update',
};

const SLOT_START = '2026-06-10T10:00:00.000Z';

const STAFF = {
  'x-user-id': 'staff-1',
  'x-user-roles': 'rescue_staff',
  'x-user-permissions': 'applications.review,applications.approve,applications.reject',
  'x-rescue-id': 'rsc-1',
};

describe('applications routes', () => {
  let app: FastifyInstance;
  let mocks: Record<string, ReturnType<typeof vi.fn>>;

  beforeEach(async () => {
    const m = makeClient();
    mocks = m.mocks;
    app = await makeApp(m.client);
  });

  afterEach(async () => {
    await app.close();
  });

  it('PATCH /api/v1/applications/:id/answers threads expectedVersion + patch', async () => {
    mocks.saveDraftAnswers.mockResolvedValue({ application: APP });
    const res = await app.inject({
      method: 'PATCH',
      url: '/api/v1/applications/app-1/answers',
      headers: ADOPTER,
      payload: { expectedVersion: 3, answersPatchJson: '{"q1":"a"}' },
    });
    expect(res.statusCode).toBe(200);
    expect(mocks.saveDraftAnswers.mock.calls[0][0]).toMatchObject({
      applicationId: 'app-1',
      expectedVersion: 3,
      answersPatchJson: '{"q1":"a"}',
    });
  });

  it('POST /api/v1/applications/:id/submit threads expectedVersion', async () => {
    mocks.submitDraft.mockResolvedValue({ application: APP });
    await app.inject({
      method: 'POST',
      url: '/api/v1/applications/app-1/submit',
      headers: ADOPTER,
      payload: { expectedVersion: 4 },
    });
    expect(mocks.submitDraft.mock.calls[0][0]).toMatchObject({
      applicationId: 'app-1',
      expectedVersion: 4,
    });
  });

  it('POST /api/v1/applications/:id/review forwards the staff note', async () => {
    mocks.startReview.mockResolvedValue({ application: APP });
    await app.inject({
      method: 'POST',
      url: '/api/v1/applications/app-1/review',
      headers: STAFF,
      payload: { note: 'opening' },
    });
    expect(mocks.startReview.mock.calls[0][0]).toMatchObject({
      applicationId: 'app-1',
      note: 'opening',
    });
  });

  it('POST /api/v1/applications/:id/home-visit/complete parses the outcome enum', async () => {
    mocks.completeHomeVisit.mockResolvedValue({ application: APP });
    await app.inject({
      method: 'POST',
      url: '/api/v1/applications/app-1/home-visit/complete',
      headers: STAFF,
      payload: { outcome: 'passed', notes: 'great fit' },
    });
    expect(mocks.completeHomeVisit.mock.calls[0][0]).toMatchObject({
      applicationId: 'app-1',
      outcome: ApplicationsV1.HomeVisitOutcome.HOME_VISIT_OUTCOME_PASSED,
    });
  });

  it('accepts the SCREAMING proto-form outcome too', async () => {
    mocks.completeHomeVisit.mockResolvedValue({ application: APP });
    await app.inject({
      method: 'POST',
      url: '/api/v1/applications/app-1/home-visit/complete',
      headers: STAFF,
      payload: { outcome: 'HOME_VISIT_OUTCOME_FAILED' },
    });
    expect(mocks.completeHomeVisit.mock.calls[0][0]).toMatchObject({
      outcome: ApplicationsV1.HomeVisitOutcome.HOME_VISIT_OUTCOME_FAILED,
    });
  });

  it('POST /api/v1/applications/:id/reject requires a reason field', async () => {
    mocks.reject.mockResolvedValue({ application: APP });
    await app.inject({
      method: 'POST',
      url: '/api/v1/applications/app-1/reject',
      headers: STAFF,
      payload: { reason: 'home unsuitable' },
    });
    expect(mocks.reject.mock.calls[0][0]).toMatchObject({
      applicationId: 'app-1',
      reason: 'home unsuitable',
    });
  });

  it('POST /api/v1/applications/:id/adopt needs no body', async () => {
    mocks.markAdopted.mockResolvedValue({ application: APP });
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/applications/app-1/adopt',
      headers: STAFF,
    });
    expect(res.statusCode).toBe(200);
    expect(mocks.markAdopted.mock.calls[0][0]).toMatchObject({ applicationId: 'app-1' });
  });

  it('GET /api/v1/applications → List with parsed status filter + scoping query', async () => {
    mocks.list.mockResolvedValue({ applications: [APP] });
    await app.inject({
      method: 'GET',
      url: '/api/v1/applications?status=submitted&limit=10&rescue=rsc-1&adopter=usr-9',
      headers: STAFF,
    });
    expect(mocks.list.mock.calls[0][0]).toMatchObject({
      statusFilter: ApplicationsV1.ApplicationStatus.APPLICATION_STATUS_SUBMITTED,
      limit: 10,
      rescueIdFilter: 'rsc-1',
      adopterIdFilter: 'usr-9',
    });
  });

  it('GET /api/v1/applications forwards the search, pet, priority and date filters', async () => {
    mocks.list.mockResolvedValue({ applications: [APP] });
    const qs = new URLSearchParams({
      search: 'jane',
      petType: 'Dog',
      petBreed: 'retriever',
      priority: 'high',
      submittedFrom: '2026-01-01T00:00:00.000Z',
      submittedTo: '2026-02-01T00:00:00.000Z',
    });
    await app.inject({ method: 'GET', url: `/api/v1/applications?${qs}`, headers: STAFF });
    expect(mocks.list.mock.calls[0][0]).toMatchObject({
      search: 'jane',
      petTypeFilter: 'Dog',
      petBreedFilter: 'retriever',
      priorityFilter: 'high',
      submittedFrom: '2026-01-01T00:00:00.000Z',
      submittedTo: '2026-02-01T00:00:00.000Z',
    });
  });

  it('GET /api/v1/applications forwards a petId filter', async () => {
    mocks.list.mockResolvedValue({ applications: [APP] });
    await app.inject({
      method: 'GET',
      url: '/api/v1/applications?petId=pet-7',
      headers: STAFF,
    });
    expect(mocks.list.mock.calls[0][0]).toMatchObject({ petIdFilter: 'pet-7' });
  });

  it('GET /api/v1/applications/:id passes includeTimeline', async () => {
    mocks.get.mockResolvedValue({ application: APP, timeline: [] });
    await app.inject({
      method: 'GET',
      url: '/api/v1/applications/app-1?timeline=true',
      headers: ADOPTER,
    });
    expect(mocks.get.mock.calls[0][0]).toMatchObject({
      applicationId: 'app-1',
      includeTimeline: true,
    });
  });

  // A submitted (frontend-visible) application for the Stage B view tests.
  const SUBMITTED = {
    ...APP,
    status: ApplicationsV1.ApplicationStatus.APPLICATION_STATUS_SUBMITTED,
    answersJson: '{"personalInfo":{"firstName":"Jo"}}',
  };

  it('GET /api/v1/applications/:id returns the timeline only when it is asked for', async () => {
    mocks.get.mockResolvedValue({
      application: SUBMITTED,
      timeline: [
        {
          entryId: 'tr-1',
          applicationId: 'app-1',
          fromStatus: ApplicationsV1.ApplicationStatus.APPLICATION_STATUS_UNSPECIFIED,
          toStatus: ApplicationsV1.ApplicationStatus.APPLICATION_STATUS_UNSPECIFIED,
          actorUserId: '',
          occurredAt: '2026-06-01T10:00:00.000Z',
          kind: ApplicationsV1.TimelineEntryKind.TIMELINE_ENTRY_KIND_VISIT_BOOKED,
          visitId: 'visit-1',
          visitType: 'meet_and_greet',
          visitScheduledAt: '2026-06-09T10:00:00.000Z',
        },
      ],
    });
    const read = async (url: string) =>
      (await app.inject({ method: 'GET', url, headers: ADOPTER })).json() as Record<
        string,
        unknown
      >;

    expect((await read('/api/v1/applications/app-1?timeline=true')).timeline).toEqual([
      {
        id: 'tr-1',
        application_id: 'app-1',
        event_type: 'visit_booked',
        title: 'Meet and greet: booked',
        description: 'Visit booked',
        created_at: '2026-06-01T10:00:00.000Z',
        created_by: '',
        visit_id: 'visit-1',
        visit_type: 'meet_and_greet',
        visit_scheduled_at: '2026-06-09T10:00:00.000Z',
      },
    ]);
    expect(await read('/api/v1/applications/app-1')).not.toHaveProperty('timeline');
  });

  it('List returns the frontend view wrapped in { data } and drops drafts', async () => {
    mocks.list.mockResolvedValue({ applications: [SUBMITTED, APP] }); // APP is a draft
    const res = await app.inject({ method: 'GET', url: '/api/v1/applications', headers: STAFF });
    const body = res.json() as { data: Array<Record<string, unknown>> };
    expect(body.data).toHaveLength(1); // the draft was filtered out
    expect(body.data[0]).toMatchObject({
      id: 'app-1',
      userId: 'usr-1',
      status: 'submitted',
      stage: 'pending',
      data: { personalInfo: { firstName: 'Jo' } },
    });
  });

  it('offset-paginates List with a real total in the canonical envelope', async () => {
    mocks.list.mockResolvedValue({ applications: [SUBMITTED], total: 42 });
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/applications?page=2&limit=20&status=submitted',
      headers: STAFF,
    });
    expect(res.statusCode).toBe(200);
    // The route calls List in offset mode (page forwarded, no cursor).
    expect(mocks.list.mock.calls[0][0]).toMatchObject({
      page: 2,
      limit: 20,
      statusFilter: ApplicationsV1.ApplicationStatus.APPLICATION_STATUS_SUBMITTED,
    });
    expect(mocks.list.mock.calls[0][0]).not.toHaveProperty('cursor');
    expect(res.json()).toMatchObject({
      success: true,
      data: [{ id: 'app-1', status: 'submitted' }],
      pagination: { page: 2, limit: 20, total: 42, totalPages: 3, hasNext: true, hasPrev: true },
    });
  });

  it('rejects a non-integer page with 400 (no gRPC call)', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/applications?page=abc',
      headers: STAFF,
    });
    expect(res.statusCode).toBe(400);
    expect(mocks.list).not.toHaveBeenCalled();
  });

  it('Get returns the frontend view in { data } for a visible application', async () => {
    mocks.get.mockResolvedValue({ application: SUBMITTED, timeline: [] });
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/applications/app-1',
      headers: ADOPTER,
    });
    expect(res.statusCode).toBe(200);
    expect((res.json() as { data: { status: string } }).data).toMatchObject({
      status: 'submitted',
    });
  });

  it('Get 404s a draft application (no frontend representation)', async () => {
    mocks.get.mockResolvedValue({ application: APP, timeline: [] }); // APP is a draft
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/applications/app-1',
      headers: ADOPTER,
    });
    expect(res.statusCode).toBe(404);
  });

  it('GET /api/v1/applications/stats collapses the counts to the frontend stats shape', async () => {
    mocks.getStats.mockResolvedValue({
      total: 10,
      draft: 2,
      submitted: 3,
      underReview: 1,
      homeVisitScheduled: 1,
      homeVisitCompleted: 1,
      approved: 1,
      rejected: 1,
      withdrawn: 0,
      adopted: 0,
    });
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/applications/stats?rescue=rsc-1',
      headers: STAFF,
    });
    expect(res.statusCode).toBe(200);
    expect((res.json() as { data: Record<string, number> }).data).toEqual({
      total: 8, // 10 - 2 drafts
      submitted: 3,
      underReview: 3, // under_review + home_visit_scheduled + home_visit_completed
      approved: 1,
      rejected: 1,
      pendingReferences: 0,
    });
    expect(mocks.getStats.mock.calls[0][0]).toMatchObject({ rescueIdFilter: 'rsc-1' });
  });

  it('POST orchestrates StartDraft→SaveDraftAnswers→SubmitDraft and returns the view', async () => {
    mocks.startDraft.mockResolvedValue({ application: { ...APP, version: 1 } });
    mocks.saveDraftAnswers.mockResolvedValue({ application: { ...APP, version: 2 } });
    mocks.submitDraft.mockResolvedValue({ application: SUBMITTED });

    const payload = { userId: 'usr-1', petId: 'pet-1', personalInfo: { firstName: 'Jo' } };
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/applications',
      headers: ADOPTER,
      payload,
    });

    expect(res.statusCode).toBe(201);
    expect((res.json() as { data: { status: string } }).data).toMatchObject({
      status: 'submitted',
    });
    expect(mocks.startDraft.mock.calls[0][0]).toEqual({ adopterId: 'usr-1', petId: 'pet-1' });
    // The whole frontend data blob is stored as answers, version threaded.
    expect(mocks.saveDraftAnswers.mock.calls[0][0]).toMatchObject({
      applicationId: 'app-1',
      expectedVersion: 1,
      answersPatchJson: JSON.stringify(payload),
    });
    expect(mocks.submitDraft.mock.calls[0][0]).toEqual({
      applicationId: 'app-1',
      expectedVersion: 2,
    });
  });

  it('POST ignores a forged userId in the body — uses the authenticated principal (ADS-879)', async () => {
    mocks.startDraft.mockResolvedValue({ application: { ...APP, version: 1 } });
    mocks.saveDraftAnswers.mockResolvedValue({ application: { ...APP, version: 2 } });
    mocks.submitDraft.mockResolvedValue({ application: SUBMITTED });

    const payload = { userId: 'attacker-2', adopterId: 'attacker-2', petId: 'pet-1' };
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/applications',
      headers: ADOPTER,
      payload,
    });

    expect(res.statusCode).toBe(201);
    expect(mocks.startDraft.mock.calls[0][0]).toEqual({ adopterId: 'usr-1', petId: 'pet-1' });
  });

  // A failure after StartDraft leaves a draft behind. StartDraft hands that
  // same draft back on the retry (it is the applications service that resumes
  // it), so the gateway's unchanged Start → Save → Submit sequence completes.
  it('POST retried after an interrupted attempt resumes the stranded draft and submits it', async () => {
    const stranded = { ...APP, version: 1 };
    mocks.startDraft.mockResolvedValue({ application: stranded });
    mocks.saveDraftAnswers
      .mockRejectedValueOnce({ code: grpcStatus.UNAVAILABLE, details: 'connection reset' })
      .mockResolvedValue({ application: { ...stranded, version: 2 } });
    mocks.submitDraft.mockResolvedValue({ application: SUBMITTED });
    const send = () =>
      app.inject({
        method: 'POST',
        url: '/api/v1/applications',
        headers: ADOPTER,
        payload: { petId: 'pet-1' },
      });

    const interrupted = await send();
    const retry = await send();

    expect(interrupted.statusCode).toBe(503);
    expect(mocks.submitDraft).toHaveBeenCalledTimes(1);
    expect(retry.statusCode).toBe(201);
    expect((retry.json() as { data: { status: string } }).data).toMatchObject({
      status: 'submitted',
    });
    expect(mocks.submitDraft.mock.calls[0][0]).toEqual({
      applicationId: stranded.applicationId,
      expectedVersion: 2,
    });
  });

  it('PATCH /:id/status approved → Approve, returns the view', async () => {
    mocks.approve.mockResolvedValue({ application: SUBMITTED });
    const res = await app.inject({
      method: 'PATCH',
      url: '/api/v1/applications/app-1/status',
      headers: STAFF,
      payload: { status: 'approved', notes: 'great home' },
    });
    expect(res.statusCode).toBe(200);
    expect(mocks.approve.mock.calls[0][0]).toMatchObject({
      applicationId: 'app-1',
      notes: 'great home',
    });
    expect((res.json() as { data: unknown }).data).toBeDefined();
  });

  it('PATCH /:id/status rejected → Reject with reason from notes', async () => {
    mocks.reject.mockResolvedValue({ application: SUBMITTED });
    await app.inject({
      method: 'PATCH',
      url: '/api/v1/applications/app-1/status',
      headers: STAFF,
      payload: { status: 'rejected', notes: 'no yard' },
    });
    expect(mocks.reject.mock.calls[0][0]).toMatchObject({
      applicationId: 'app-1',
      reason: 'no yard',
    });
  });

  it('PATCH /:id/status with an unsupported target → 400', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: '/api/v1/applications/app-1/status',
      headers: STAFF,
      payload: { status: 'under_review' },
    });
    expect(res.statusCode).toBe(400);
  });

  it('PUT /:id (update) reads the current version then SaveDraftAnswers with the blob', async () => {
    mocks.get.mockResolvedValue({ application: { ...SUBMITTED, version: 5 }, timeline: [] });
    mocks.saveDraftAnswers.mockResolvedValue({ application: SUBMITTED });
    const payload = { personalInfo: { firstName: 'Jo' } };
    const res = await app.inject({
      method: 'PUT',
      url: '/api/v1/applications/app-1',
      headers: ADOPTER,
      payload,
    });
    expect(res.statusCode).toBe(200);
    expect(mocks.get.mock.calls[0][0]).toMatchObject({ applicationId: 'app-1' });
    expect(mocks.saveDraftAnswers.mock.calls[0][0]).toEqual({
      applicationId: 'app-1',
      expectedVersion: 5,
      answersPatchJson: JSON.stringify(payload),
    });
  });

  it('PUT /:id/withdraw → Withdraw, returns the view', async () => {
    mocks.withdraw.mockResolvedValue({ application: SUBMITTED });
    const res = await app.inject({
      method: 'PUT',
      url: '/api/v1/applications/app-1/withdraw',
      headers: ADOPTER,
      payload: { reason: 'found another pet' },
    });
    expect(res.statusCode).toBe(200);
    expect(mocks.withdraw.mock.calls[0][0]).toMatchObject({
      applicationId: 'app-1',
      reason: 'found another pet',
    });
  });

  it('maps a service UNIMPLEMENTED (StartDraft stub) → 501', async () => {
    mocks.startDraft.mockRejectedValue({
      code: grpcStatus.UNIMPLEMENTED,
      details: 'StartDraft not yet implemented',
    });
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/applications',
      headers: ADOPTER,
      payload: { adopterId: 'usr-1', petId: 'pet-1' },
    });
    expect(res.statusCode).toBe(501);
  });

  it('maps PERMISSION_DENIED → 403 and NOT_FOUND → 404', async () => {
    mocks.list.mockRejectedValue({ code: grpcStatus.PERMISSION_DENIED, details: 'nope' });
    const denied = await app.inject({
      method: 'GET',
      url: '/api/v1/applications',
      headers: ADOPTER,
    });
    expect(denied.statusCode).toBe(403);

    mocks.get.mockRejectedValue({ code: grpcStatus.NOT_FOUND, details: 'gone' });
    const missing = await app.inject({
      method: 'GET',
      url: '/api/v1/applications/app-x',
      headers: ADOPTER,
    });
    expect(missing.statusCode).toBe(404);
  });

  it('GET /api/v1/profile/application-defaults returns the parsed defaults in { data }', async () => {
    mocks.getApplicationDefaults.mockResolvedValue({
      defaultsJson: JSON.stringify({ personalInfo: { firstName: 'Jo' } }),
    });
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/profile/application-defaults',
      headers: ADOPTER,
    });
    expect(res.statusCode).toBe(200);
    expect((res.json() as { data: unknown }).data).toEqual({
      personalInfo: { firstName: 'Jo' },
    });
    expect(mocks.getApplicationDefaults.mock.calls[0][0]).toEqual({});
  });

  it('GET /api/v1/profile/application-defaults returns {} when the adopter has no saved row', async () => {
    mocks.getApplicationDefaults.mockResolvedValue({ defaultsJson: '' });
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/profile/application-defaults',
      headers: ADOPTER,
    });
    expect((res.json() as { data: unknown }).data).toEqual({});
  });

  it('PUT /api/v1/profile/application-defaults sends the patch and returns the merged result', async () => {
    mocks.updateApplicationDefaults.mockResolvedValue({
      defaultsJson: JSON.stringify({ personalInfo: { firstName: 'Grace', lastName: 'Hopper' } }),
    });
    const res = await app.inject({
      method: 'PUT',
      url: '/api/v1/profile/application-defaults',
      headers: ADOPTER,
      payload: { applicationDefaults: { personalInfo: { firstName: 'Grace' } } },
    });
    expect(res.statusCode).toBe(200);
    expect(mocks.updateApplicationDefaults.mock.calls[0][0]).toEqual({
      defaultsPatchJson: JSON.stringify({ personalInfo: { firstName: 'Grace' } }),
    });
    expect((res.json() as { data: unknown }).data).toEqual({
      personalInfo: { firstName: 'Grace', lastName: 'Hopper' },
    });
  });

  it('GET /api/v1/applications/drafts/:petId returns the draft payload in { data }', async () => {
    mocks.getApplicationDraft.mockResolvedValue({
      found: true,
      answersJson: JSON.stringify({ q1: 'a' }),
      updatedAt: '2026-06-20T10:00:00.000Z',
      expiresAt: '2026-07-20T10:00:00.000Z',
    });
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/applications/drafts/pet-1',
      headers: ADOPTER,
    });
    expect(res.statusCode).toBe(200);
    expect((res.json() as { data: unknown }).data).toEqual({
      petId: 'pet-1',
      answers: { q1: 'a' },
      updatedAt: '2026-06-20T10:00:00.000Z',
      expiresAt: '2026-07-20T10:00:00.000Z',
    });
    expect(mocks.getApplicationDraft.mock.calls[0][0]).toEqual({ petId: 'pet-1' });
  });

  it('GET /api/v1/applications/drafts/:petId 404s when the caller has no draft', async () => {
    mocks.getApplicationDraft.mockResolvedValue({ found: false, answersJson: '', updatedAt: '' });
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/applications/drafts/pet-1',
      headers: ADOPTER,
    });
    expect(res.statusCode).toBe(404);
  });

  it('PUT /api/v1/applications/drafts/:petId sends answers and returns the saved payload', async () => {
    mocks.saveApplicationDraft.mockResolvedValue({
      answersJson: JSON.stringify({ q1: 'a' }),
      updatedAt: '2026-06-20T10:00:00.000Z',
      expiresAt: undefined,
    });
    const res = await app.inject({
      method: 'PUT',
      url: '/api/v1/applications/drafts/pet-1',
      headers: ADOPTER,
      payload: { answers: { q1: 'a' } },
    });
    expect(res.statusCode).toBe(200);
    expect(mocks.saveApplicationDraft.mock.calls[0][0]).toEqual({
      petId: 'pet-1',
      answersJson: JSON.stringify({ q1: 'a' }),
    });
    expect((res.json() as { data: { expiresAt: string | null } }).data).toEqual({
      petId: 'pet-1',
      answers: { q1: 'a' },
      updatedAt: '2026-06-20T10:00:00.000Z',
      expiresAt: null,
    });
  });

  it('DELETE /api/v1/applications/drafts/:petId returns 204', async () => {
    mocks.deleteApplicationDraft.mockResolvedValue({});
    const res = await app.inject({
      method: 'DELETE',
      url: '/api/v1/applications/drafts/pet-1',
      headers: ADOPTER,
    });
    expect(res.statusCode).toBe(204);
    expect(mocks.deleteApplicationDraft.mock.calls[0][0]).toEqual({ petId: 'pet-1' });
  });

  it('does not let the drafts route shadow GET /api/v1/applications/:id', async () => {
    mocks.get.mockResolvedValue({ application: SUBMITTED, timeline: [] });
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/applications/app-1',
      headers: ADOPTER,
    });
    expect(res.statusCode).toBe(200);
    expect(mocks.get).toHaveBeenCalled();
    expect(mocks.getApplicationDraft).not.toHaveBeenCalled();
  });

  it('maps PERMISSION_DENIED on GET /api/v1/profile/application-defaults → 403', async () => {
    mocks.getApplicationDefaults.mockRejectedValue({
      code: grpcStatus.PERMISSION_DENIED,
      details: 'nope',
    });
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/profile/application-defaults',
      headers: ADOPTER,
    });
    expect(res.statusCode).toBe(403);
  });

  it('threads x-user-* metadata to the gRPC client', async () => {
    mocks.approve.mockResolvedValue({ application: APP });
    await app.inject({
      method: 'POST',
      url: '/api/v1/applications/app-1/approve',
      headers: STAFF,
      payload: { notes: 'ok' },
    });
    const metadata = mocks.approve.mock.calls[0][1];
    expect(metadata.get('x-user-id')).toEqual(['staff-1']);
    expect(metadata.get('x-rescue-id')).toEqual(['rsc-1']);
  });

  describe('PATCH /api/v1/applications/bulk-update', () => {
    it('requires a non-empty applicationIds array', async () => {
      const res = await app.inject({
        method: 'PATCH',
        url: '/api/v1/applications/bulk-update',
        headers: STAFF,
        payload: { applicationIds: [], updates: { status: 'approved' } },
      });
      expect(res.statusCode).toBe(400);
    });

    // ADS-1323: unbounded applicationIds fanned out one gRPC call per id
    // with no cap — commit 08dc01a capped reports/execute the same way.
    it('rejects an applicationIds batch over the item cap with 400 (no RPC calls)', async () => {
      const applicationIds = Array.from({ length: 101 }, (_, i) => `app-${i}`);
      const res = await app.inject({
        method: 'PATCH',
        url: '/api/v1/applications/bulk-update',
        headers: STAFF,
        payload: { applicationIds, updates: { status: 'approved' } },
      });
      expect(res.statusCode).toBe(400);
      expect(mocks.approve).not.toHaveBeenCalled();
    });

    it('status: approved → Approve for every id, reporting an all-success summary', async () => {
      mocks.approve.mockResolvedValue({ application: SUBMITTED });
      const res = await app.inject({
        method: 'PATCH',
        url: '/api/v1/applications/bulk-update',
        headers: STAFF,
        payload: {
          applicationIds: ['app-1', 'app-2'],
          updates: { status: 'approved', notes: 'great home' },
        },
      });
      expect(res.statusCode).toBe(200);
      expect(mocks.approve).toHaveBeenCalledTimes(2);
      expect(mocks.approve.mock.calls[0][0]).toMatchObject({
        applicationId: 'app-1',
        notes: 'great home',
      });
      expect(mocks.approve.mock.calls[1][0]).toMatchObject({ applicationId: 'app-2' });
      expect(res.json()).toEqual({ data: { successCount: 2, failureCount: 0, failures: [] } });
    });

    it('status: rejected → Reject, preferring rejectionReason over notes', async () => {
      mocks.reject.mockResolvedValue({ application: SUBMITTED });
      await app.inject({
        method: 'PATCH',
        url: '/api/v1/applications/bulk-update',
        headers: STAFF,
        payload: {
          applicationIds: ['app-1'],
          updates: { status: 'rejected', notes: 'fallback', rejectionReason: 'no yard' },
        },
      });
      expect(mocks.reject.mock.calls[0][0]).toMatchObject({
        applicationId: 'app-1',
        reason: 'no yard',
      });
    });

    it('status: withdrawn → Withdraw with withdrawalReason', async () => {
      mocks.withdraw.mockResolvedValue({ application: SUBMITTED });
      await app.inject({
        method: 'PATCH',
        url: '/api/v1/applications/bulk-update',
        headers: ADOPTER,
        payload: {
          applicationIds: ['app-1'],
          updates: { status: 'withdrawn', withdrawalReason: 'found another pet' },
        },
      });
      expect(mocks.withdraw.mock.calls[0][0]).toMatchObject({
        applicationId: 'app-1',
        reason: 'found another pet',
      });
    });

    it('stage: reviewing → StartReview (single-row stage transition, ADS-642)', async () => {
      mocks.startReview.mockResolvedValue({ application: SUBMITTED });
      await app.inject({
        method: 'PATCH',
        url: '/api/v1/applications/bulk-update',
        headers: STAFF,
        payload: { applicationIds: ['app-1'], updates: { stage: 'reviewing' } },
      });
      expect(mocks.startReview.mock.calls[0][0]).toMatchObject({ applicationId: 'app-1' });
    });

    it('stage: visiting → ScheduleHomeVisit, requires scheduledAt', async () => {
      mocks.scheduleHomeVisit.mockResolvedValue({ application: SUBMITTED });
      const ok = await app.inject({
        method: 'PATCH',
        url: '/api/v1/applications/bulk-update',
        headers: STAFF,
        payload: {
          applicationIds: ['app-1'],
          updates: { stage: 'visiting', scheduledAt: '2026-07-01T10:00:00.000Z' },
        },
      });
      expect(mocks.scheduleHomeVisit.mock.calls[0][0]).toMatchObject({
        applicationId: 'app-1',
        scheduledAt: '2026-07-01T10:00:00.000Z',
      });
      expect((ok.json() as { data: { successCount: number } }).data.successCount).toBe(1);

      const missingDate = await app.inject({
        method: 'PATCH',
        url: '/api/v1/applications/bulk-update',
        headers: STAFF,
        payload: { applicationIds: ['app-2'], updates: { stage: 'visiting' } },
      });
      const body = missingDate.json() as { data: { failureCount: number } };
      expect(body.data.failureCount).toBe(1);
    });

    it('stage: deciding → CompleteHomeVisit with the parsed outcome', async () => {
      mocks.completeHomeVisit.mockResolvedValue({ application: SUBMITTED });
      await app.inject({
        method: 'PATCH',
        url: '/api/v1/applications/bulk-update',
        headers: STAFF,
        payload: {
          applicationIds: ['app-1'],
          updates: { stage: 'deciding', outcome: 'passed', notes: 'all good' },
        },
      });
      expect(mocks.completeHomeVisit.mock.calls[0][0]).toMatchObject({
        applicationId: 'app-1',
        outcome: ApplicationsV1.HomeVisitOutcome.HOME_VISIT_OUTCOME_PASSED,
        notes: 'all good',
      });
    });

    it('an unrecognised updates shape is a per-item failure, not a 400', async () => {
      const res = await app.inject({
        method: 'PATCH',
        url: '/api/v1/applications/bulk-update',
        headers: STAFF,
        payload: { applicationIds: ['app-1'], updates: { foo: 'bar' } },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json() as { data: { failureCount: number; failures: unknown[] } };
      expect(body.data.failureCount).toBe(1);
      expect(body.data.failures).toEqual([
        {
          applicationId: 'app-1',
          error: 'updates must include a recognised status or stage transition',
        },
      ]);
    });

    it('one failing id does not block the others from succeeding', async () => {
      mocks.approve.mockResolvedValueOnce({ application: SUBMITTED }).mockRejectedValueOnce({
        code: grpcStatus.FAILED_PRECONDITION,
        details: 'already decided',
      });
      const res = await app.inject({
        method: 'PATCH',
        url: '/api/v1/applications/bulk-update',
        headers: STAFF,
        payload: { applicationIds: ['app-1', 'app-2'], updates: { status: 'approved' } },
      });
      const body = res.json() as {
        data: {
          successCount: number;
          failureCount: number;
          failures: Array<{ applicationId: string; error: string }>;
        };
      };
      expect(body.data.successCount).toBe(1);
      expect(body.data.failureCount).toBe(1);
      expect(body.data.failures).toEqual([{ applicationId: 'app-2', error: 'already decided' }]);
    });

    it('a server-side (5xx) failure is reported generically, not with internal details', async () => {
      mocks.approve.mockRejectedValue({ code: grpcStatus.INTERNAL, details: 'db connection lost' });
      const res = await app.inject({
        method: 'PATCH',
        url: '/api/v1/applications/bulk-update',
        headers: STAFF,
        payload: { applicationIds: ['app-1'], updates: { status: 'approved' } },
      });
      const body = res.json() as { data: { failures: Array<{ error: string }> } };
      expect(body.data.failures[0].error).toBe('internal_error');
    });
  });

  describe('home visits (ADS-1152)', () => {
    const VISIT = {
      visitId: 'visit-1',
      applicationId: 'app-1',
      scheduledDate: '2026-06-10',
      scheduledTime: '14:00:00',
      status: 'scheduled',
      createdAt: '2026-06-01T00:00:00.000Z',
      updatedAt: '2026-06-01T00:00:00.000Z',
    };

    it('GET /:id/home-visits wraps the visit list in { success, visits }', async () => {
      mocks.listHomeVisits.mockResolvedValue({ visits: [VISIT] });
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/applications/app-1/home-visits',
        headers: STAFF,
      });
      expect(res.statusCode).toBe(200);
      const body = res.json() as { success: boolean; visits: Array<{ id: string }> };
      expect(body.success).toBe(true);
      expect(body.visits[0].id).toBe('visit-1');
    });

    it("GET /home-visits/mine lists the caller's visits as views (#1929)", async () => {
      mocks.listMyHomeVisits.mockResolvedValue({
        visits: [
          {
            visitId: 'visit-1',
            applicationId: 'app-1',
            rescueId: 'rsc-1',
            scheduledDate: '2026-06-10',
            scheduledTime: '14:00:00',
            status: 'scheduled',
            visitType: 'home_check',
            mode: 'in_person',
            applicantName: 'Sam Adopter',
            address: '1 High Street, Leeds, LS1 1AA',
          },
        ],
      });
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/home-visits/mine',
        headers: STAFF,
      });
      expect(res.statusCode).toBe(200);
      expect(mocks.listMyHomeVisits.mock.calls[0][0]).toEqual({});
      expect(res.json()).toEqual({
        success: true,
        visits: [
          {
            id: 'visit-1',
            applicationId: 'app-1',
            rescueId: 'rsc-1',
            scheduledDate: '2026-06-10',
            scheduledTime: '14:00:00',
            status: 'scheduled',
            visitType: 'home_check',
            mode: 'in_person',
            applicantName: 'Sam Adopter',
            address: '1 High Street, Leeds, LS1 1AA',
          },
        ],
      });
    });

    it('GET /home-visits/mine maps a denied caller to 403 (#1929)', async () => {
      mocks.listMyHomeVisits.mockRejectedValue(
        Object.assign(new Error('denied'), { code: grpcStatus.PERMISSION_DENIED })
      );
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/home-visits/mine',
        headers: STAFF,
      });
      expect(res.statusCode).toBe(403);
    });

    it("PUT forwards a checker's outcome_notes as outcomeNotes (#1929)", async () => {
      mocks.updateHomeVisit.mockResolvedValue({ visit: { ...VISIT, status: 'completed' } });
      await app.inject({
        method: 'PUT',
        url: '/api/v1/applications/app-1/home-visits/visit-1',
        headers: STAFF,
        payload: { status: 'completed', outcome: 'approved', outcome_notes: 'secure garden' },
      });
      expect(mocks.updateHomeVisit.mock.calls[0][0]).toMatchObject({
        outcome: 'approved',
        outcomeNotes: 'secure garden',
      });
    });

    it('PUT /:id/home-visits/:visitId translates snake_case body → the gRPC request', async () => {
      mocks.updateHomeVisit.mockResolvedValue({ visit: { ...VISIT, status: 'in_progress' } });
      const res = await app.inject({
        method: 'PUT',
        url: '/api/v1/applications/app-1/home-visits/visit-1',
        headers: STAFF,
        payload: { status: 'in_progress', started_at: '2026-06-10T14:00:00.000Z' },
      });
      expect(res.statusCode).toBe(200);
      expect(mocks.updateHomeVisit.mock.calls[0][0]).toMatchObject({
        applicationId: 'app-1',
        visitId: 'visit-1',
        status: 'in_progress',
      });
      const body = res.json() as { success: boolean; visit: { status: string } };
      expect(body.success).toBe(true);
      expect(body.visit.status).toBe('in_progress');
    });

    it('PUT folds `conditions` into outcome_notes for a conditional completion', async () => {
      mocks.updateHomeVisit.mockResolvedValue({ visit: { ...VISIT, status: 'completed' } });
      await app.inject({
        method: 'PUT',
        url: '/api/v1/applications/app-1/home-visits/visit-1',
        headers: STAFF,
        payload: { status: 'completed', outcome: 'conditional', conditions: 'needs a fence' },
      });
      expect(mocks.updateHomeVisit.mock.calls[0][0]).toMatchObject({
        outcome: 'conditional',
        outcomeNotes: 'needs a fence',
      });
    });

    // ADS-1175 — a cancellation reason must reach the service as
    // cancelledReason (persisted to cancelled_reason + the transition row).
    it('PUT forwards cancelled_reason as the gRPC cancelledReason', async () => {
      mocks.updateHomeVisit.mockResolvedValue({ visit: { ...VISIT, status: 'cancelled' } });
      const res = await app.inject({
        method: 'PUT',
        url: '/api/v1/applications/app-1/home-visits/visit-1',
        headers: STAFF,
        payload: {
          status: 'cancelled',
          cancelled_reason: 'adopter withdrew',
          cancelled_at: '2026-06-10T10:00:00.000Z',
        },
      });
      expect(res.statusCode).toBe(200);
      expect(mocks.updateHomeVisit.mock.calls[0][0]).toMatchObject({
        status: 'cancelled',
        cancelledReason: 'adopter withdrew',
      });
    });

    it('POST /:id/home-visit/schedule forwards visitType, mode and videoLink', async () => {
      mocks.scheduleHomeVisit.mockResolvedValue({ application: SUBMITTED });
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/applications/app-1/home-visit/schedule',
        headers: STAFF,
        payload: {
          scheduledAt: '2026-07-01T10:00:00.000Z',
          visitType: 'meet_and_greet',
          mode: 'video',
          videoLink: 'https://meet.example.org/room/abc',
        },
      });
      expect(res.statusCode).toBe(200);
      expect(mocks.scheduleHomeVisit.mock.calls[0][0]).toMatchObject({
        applicationId: 'app-1',
        visitType: 'meet_and_greet',
        mode: 'video',
        videoLink: 'https://meet.example.org/room/abc',
      });
    });

    it('POST /:id/home-visit/schedule forwards the chosen checker (#1931)', async () => {
      mocks.scheduleHomeVisit.mockResolvedValue({ application: SUBMITTED });
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/applications/app-1/home-visit/schedule',
        headers: STAFF,
        payload: { scheduledAt: '2026-07-01T10:00:00.000Z', assignedStaff: 'usr-checker' },
      });
      expect(res.statusCode).toBe(200);
      expect(mocks.scheduleHomeVisit.mock.calls[0][0]).toMatchObject({
        applicationId: 'app-1',
        assignedStaff: 'usr-checker',
      });
    });

    it('PUT forwards mode and video_link as mode / videoLink', async () => {
      mocks.updateHomeVisit.mockResolvedValue({ visit: { ...VISIT, mode: 'video' } });
      const res = await app.inject({
        method: 'PUT',
        url: '/api/v1/applications/app-1/home-visits/visit-1',
        headers: STAFF,
        payload: { mode: 'video', video_link: 'https://meet.example.org/room/abc' },
      });
      expect(res.statusCode).toBe(200);
      expect(mocks.updateHomeVisit.mock.calls[0][0]).toMatchObject({
        mode: 'video',
        videoLink: 'https://meet.example.org/room/abc',
      });
    });

    it('PUT rejects an oversized video_link at the edge', async () => {
      const res = await app.inject({
        method: 'PUT',
        url: '/api/v1/applications/app-1/home-visits/visit-1',
        headers: STAFF,
        payload: { video_link: `https://meet.example.org/${'a'.repeat(2100)}` },
      });
      expect(res.statusCode).toBe(400);
      expect(mocks.updateHomeVisit).not.toHaveBeenCalled();
    });

    it('PUT 500s with a clean message when the service returns no visit', async () => {
      mocks.updateHomeVisit.mockResolvedValue({});
      const res = await app.inject({
        method: 'PUT',
        url: '/api/v1/applications/app-1/home-visits/visit-1',
        headers: STAFF,
        payload: { status: 'in_progress' },
      });
      expect(res.statusCode).toBe(500);
    });
  });

  describe('reference checks (ADS-1140)', () => {
    it('PATCH /:id/references requires a referenceId', async () => {
      const res = await app.inject({
        method: 'PATCH',
        url: '/api/v1/applications/app-1/references',
        headers: STAFF,
        payload: { status: 'contacted' },
      });
      expect(res.statusCode).toBe(400);
      expect(mocks.updateReferenceCheck).not.toHaveBeenCalled();
    });

    it('PATCH /:id/references forwards referenceId/status/notes/contacted_at', async () => {
      mocks.updateReferenceCheck.mockResolvedValue({
        reference: {
          referenceId: 'ref-0',
          applicationId: 'app-1',
          name: 'Ada',
          email: 'ada@example.com',
          relationship: 'friend',
          status: 'contacted',
        },
      });
      const res = await app.inject({
        method: 'PATCH',
        url: '/api/v1/applications/app-1/references',
        headers: STAFF,
        payload: {
          referenceId: 'ref-0',
          status: 'contacted',
          notes: 'left a voicemail',
          contacted_at: '2026-06-05T10:00:00.000Z',
        },
      });
      expect(res.statusCode).toBe(200);
      expect(mocks.updateReferenceCheck.mock.calls[0][0]).toEqual({
        applicationId: 'app-1',
        referenceId: 'ref-0',
        status: 'contacted',
        notes: 'left a voicemail',
        contactedAt: '2026-06-05T10:00:00.000Z',
      });
    });
  });

  describe('list reference checks (#1937)', () => {
    const URL = '/api/v1/applications/app-1/references';

    it('GET returns each reference with its status, sends and whether it can be emailed', async () => {
      mocks.listReferenceChecks.mockResolvedValue({
        references: [
          {
            referenceId: 'form-reference',
            name: 'Ada',
            relationship: 'friend',
            status: 'contacted',
            sendCount: 1,
            canSendRequest: true,
          },
        ],
        maxSends: 3,
      });

      const res = await app.inject({ method: 'GET', url: URL, headers: STAFF });

      expect(res.statusCode).toBe(200);
      expect(mocks.listReferenceChecks.mock.calls[0][0]).toEqual({ applicationId: 'app-1' });
      expect(res.json()).toEqual({
        success: true,
        data: [
          {
            id: 'form-reference',
            name: 'Ada',
            relationship: 'friend',
            status: 'contacted',
            sendCount: 1,
            canSendRequest: true,
          },
        ],
        maxSends: 3,
      });
    });

    it.each([
      ['PERMISSION_DENIED', 7, 403],
      ['NOT_FOUND', 5, 404],
    ])('GET maps a %s refusal to HTTP %i', async (_name, code, httpStatus) => {
      mocks.listReferenceChecks.mockRejectedValue(Object.assign(new Error('refused'), { code }));

      const res = await app.inject({ method: 'GET', url: URL, headers: STAFF });

      expect(res.statusCode).toBe(httpStatus);
    });
  });

  describe('send reference request (#1937)', () => {
    const URL = '/api/v1/applications/app-1/references/ref-0/request';

    it('POST forwards the ids from the path and returns the contacted check and the cap', async () => {
      mocks.sendReferenceRequest.mockResolvedValue({
        reference: {
          referenceId: 'ref-0',
          applicationId: 'app-1',
          name: 'Ada',
          email: 'ada@example.com',
          relationship: 'friend',
          status: 'contacted',
        },
        expiresAt: '2026-07-15T10:00:00.000Z',
        sendCount: 2,
        maxSends: 3,
      });

      const res = await app.inject({ method: 'POST', url: URL, headers: STAFF });

      expect(res.statusCode).toBe(200);
      expect(mocks.sendReferenceRequest.mock.calls[0][0]).toEqual({
        applicationId: 'app-1',
        referenceId: 'ref-0',
      });
      expect(res.json()).toMatchObject({
        success: true,
        data: { id: 'ref-0', status: 'contacted' },
        expiresAt: '2026-07-15T10:00:00.000Z',
        sendCount: 2,
        maxSends: 3,
      });
    });

    it.each([
      ['PERMISSION_DENIED', 7, 403],
      ['NOT_FOUND', 5, 404],
      ['INVALID_ARGUMENT', 3, 400],
      ['FAILED_PRECONDITION (cap reached, closed application)', 9, 409],
      ['UNAVAILABLE (email could not be queued)', 14, 503],
    ])('POST maps a %s refusal to HTTP %i', async (_name, code, httpStatus) => {
      mocks.sendReferenceRequest.mockRejectedValue(Object.assign(new Error('refused'), { code }));

      const res = await app.inject({ method: 'POST', url: URL, headers: STAFF });

      expect(res.statusCode).toBe(httpStatus);
    });

    it('POST is rate limited per client: the 11th send in a minute is 429', async () => {
      const limited = Fastify({ logger: false });
      await limited.register(rateLimit, { global: false, max: 1000, timeWindow: '1 minute' });
      const fresh = makeClient();
      await registerApplicationsRoutes(limited, { client: fresh.client });
      fresh.mocks.sendReferenceRequest.mockResolvedValue({
        reference: {
          referenceId: 'ref-0',
          applicationId: 'app-1',
          name: 'Ada',
          email: 'ada@example.com',
          relationship: 'friend',
          status: 'contacted',
        },
        expiresAt: '2026-07-15T10:00:00.000Z',
        sendCount: 1,
        maxSends: 3,
      });

      const statuses: number[] = [];
      for (let i = 0; i < 11; i += 1) {
        const res = await limited.inject({ method: 'POST', url: URL, headers: STAFF });
        statuses.push(res.statusCode);
      }
      await limited.close();

      expect(statuses.slice(0, 10).every(s => s === 200)).toBe(true);
      expect(statuses[10]).toBe(429);
    });
  });

  describe('adopter check-ins (#1908)', () => {
    const CHECK_IN_ID = '33333333-3333-4333-8333-333333333333';
    const RESPOND_URL = `/api/v1/check-ins/${CHECK_IN_ID}/response`;
    const CHECK_IN = {
      checkInId: CHECK_IN_ID,
      applicationId: 'app-1',
      rescueId: 'rsc-1',
      petId: 'pet-1',
      offsetDays: 3,
      dueAt: '2026-06-04T08:00:00.000Z',
      sentAt: '2026-06-04T09:00:00.000Z',
    };

    it('GET /api/v1/check-ins returns the caller’s pending check-ins', async () => {
      mocks.listMyPendingCheckIns.mockResolvedValue({ checkIns: [CHECK_IN] });
      const res = await app.inject({ method: 'GET', url: '/api/v1/check-ins', headers: ADOPTER });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({
        data: [{ ...CHECK_IN, respondedAt: null, mood: null }],
      });
      expect(mocks.listMyPendingCheckIns.mock.calls[0][0]).toEqual({});
    });

    it('POST /response forwards the mood and note and returns the answered check-in', async () => {
      mocks.respondToCheckIn.mockResolvedValue({
        checkIn: { ...CHECK_IN, respondedAt: '2026-06-05T10:00:00.000Z', mood: 'struggling' },
      });
      const res = await app.inject({
        method: 'POST',
        url: RESPOND_URL,
        headers: ADOPTER,
        payload: { mood: 'struggling', note: 'Barking at night' },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().data).toMatchObject({
        checkInId: CHECK_IN_ID,
        mood: 'struggling',
        respondedAt: '2026-06-05T10:00:00.000Z',
      });
      expect(res.json().data).not.toHaveProperty('note');
      expect(mocks.respondToCheckIn.mock.calls[0][0]).toEqual({
        checkInId: CHECK_IN_ID,
        mood: 'struggling',
        note: 'Barking at night',
      });
    });

    it('POST /response without a note sends none', async () => {
      mocks.respondToCheckIn.mockResolvedValue({ checkIn: { ...CHECK_IN, mood: 'going_well' } });
      await app.inject({
        method: 'POST',
        url: RESPOND_URL,
        headers: ADOPTER,
        payload: { mood: 'going_well' },
      });
      expect(mocks.respondToCheckIn.mock.calls[0][0]).toEqual({
        checkInId: CHECK_IN_ID,
        mood: 'going_well',
      });
    });

    it.each([
      ['an unknown mood', { mood: 'fine' }],
      ['a missing mood', { note: 'hello' }],
      ['a note over 1000 characters', { mood: 'going_well', note: 'x'.repeat(1001) }],
    ])('POST /response rejects %s with 400', async (_label, payload) => {
      const res = await app.inject({ method: 'POST', url: RESPOND_URL, headers: ADOPTER, payload });
      expect(res.statusCode).toBe(400);
      expect(mocks.respondToCheckIn).not.toHaveBeenCalled();
    });

    it('POST /response does not echo a rejected note back', async () => {
      const note = `secret-home-detail ${'x'.repeat(1001)}`;
      const res = await app.inject({
        method: 'POST',
        url: RESPOND_URL,
        headers: ADOPTER,
        payload: { mood: 'going_well', note },
      });
      expect(res.statusCode).toBe(400);
      expect(res.body).not.toContain('secret-home-detail');
    });

    it.each([
      ['a second answer', grpcStatus.FAILED_PRECONDITION, 409],
      ['another adopter’s check-in', grpcStatus.NOT_FOUND, 404],
    ])('POST /response maps %s to %s', async (_label, code, httpStatus) => {
      mocks.respondToCheckIn.mockRejectedValue({ code, details: 'nope' });
      const res = await app.inject({
        method: 'POST',
        url: RESPOND_URL,
        headers: ADOPTER,
        payload: { mood: 'going_well' },
      });
      expect(res.statusCode).toBe(httpStatus);
    });
  });

  describe('visit slots and booking (#1930)', () => {
    const RESCUE_ID = '11111111-1111-4111-8111-111111111111';
    const SLOT_ID = '22222222-2222-4222-8222-222222222222';
    const VISIT_ID = '33333333-3333-4333-8333-333333333333';
    const APPLICATION_ID = '44444444-4444-4444-8444-444444444444';
    const SLOT = {
      slotId: SLOT_ID,
      rescueId: RESCUE_ID,
      startsAt: '2026-06-10T10:00:00.000Z',
      durationMinutes: 60,
      visitType: 'meet_and_greet',
      mode: 'in_person',
      booked: false,
    };
    const VISIT = {
      visitId: VISIT_ID,
      applicationId: APPLICATION_ID,
      scheduledDate: '2026-06-10',
      scheduledTime: '11:00:00',
      status: 'scheduled',
      visitType: 'meet_and_greet',
      mode: 'in_person',
      slotId: SLOT_ID,
      rescheduleCount: 1,
      createdAt: '2026-06-01T00:00:00.000Z',
      updatedAt: '2026-06-01T00:00:00.000Z',
    };

    it('POST /rescues/:rescueId/visit-slots forwards the slot and returns 201', async () => {
      mocks.createVisitSlot.mockResolvedValue({ slot: SLOT });
      const res = await app.inject({
        method: 'POST',
        url: `/api/v1/rescues/${RESCUE_ID}/visit-slots`,
        headers: STAFF,
        payload: {
          startsAt: SLOT.startsAt,
          durationMinutes: 60,
          visitType: 'meet_and_greet',
          mode: 'video',
          videoLink: 'https://meet.example.org/abc',
          checkerUserId: 'chk-1',
        },
      });
      expect(res.statusCode).toBe(201);
      expect(res.json().data).toMatchObject({ slotId: SLOT_ID, booked: false });
      expect(mocks.createVisitSlot.mock.calls[0][0]).toEqual({
        rescueId: RESCUE_ID,
        startsAt: SLOT.startsAt,
        durationMinutes: 60,
        visitType: 'meet_and_greet',
        mode: 'video',
        videoLink: 'https://meet.example.org/abc',
        checkerUserId: 'chk-1',
      });
    });

    it.each([
      ['a missing start', { durationMinutes: 60, visitType: 'home_check', mode: 'in_person' }],
      [
        'an unknown visit type',
        { startsAt: SLOT_START, durationMinutes: 60, visitType: 'party', mode: 'in_person' },
      ],
      [
        'a non-integer duration',
        {
          startsAt: SLOT_START,
          durationMinutes: 'long',
          visitType: 'home_check',
          mode: 'in_person',
        },
      ],
    ])('POST /visit-slots rejects %s with 400', async (_label, payload) => {
      const res = await app.inject({
        method: 'POST',
        url: `/api/v1/rescues/${RESCUE_ID}/visit-slots`,
        headers: STAFF,
        payload,
      });
      expect(res.statusCode).toBe(400);
      expect(mocks.createVisitSlot).not.toHaveBeenCalled();
    });

    it('GET /rescues/:rescueId/visit-slots lists the slots, passing from along', async () => {
      mocks.listVisitSlots.mockResolvedValue({ slots: [SLOT] });
      const res = await app.inject({
        method: 'GET',
        url: `/api/v1/rescues/${RESCUE_ID}/visit-slots?from=2026-06-01T00:00:00.000Z`,
        headers: STAFF,
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().data).toEqual([SLOT]);
      expect(mocks.listVisitSlots.mock.calls[0][0]).toEqual({
        rescueId: RESCUE_ID,
        from: '2026-06-01T00:00:00.000Z',
      });
    });

    it('DELETE /rescues/:rescueId/visit-slots/:slotId returns 204', async () => {
      mocks.deleteVisitSlot.mockResolvedValue({});
      const res = await app.inject({
        method: 'DELETE',
        url: `/api/v1/rescues/${RESCUE_ID}/visit-slots/${SLOT_ID}`,
        headers: STAFF,
      });
      expect(res.statusCode).toBe(204);
      expect(mocks.deleteVisitSlot.mock.calls[0][0]).toEqual({
        rescueId: RESCUE_ID,
        slotId: SLOT_ID,
      });
    });

    it('maps a booked slot refusal to 409', async () => {
      mocks.deleteVisitSlot.mockRejectedValue(
        Object.assign(new Error('slot is booked'), { code: grpcStatus.FAILED_PRECONDITION })
      );
      const res = await app.inject({
        method: 'DELETE',
        url: `/api/v1/rescues/${RESCUE_ID}/visit-slots/${SLOT_ID}`,
        headers: STAFF,
      });
      expect(res.statusCode).toBe(409);
    });

    it('GET /applications/:id/visit-slots lists the available slots, narrowed by type', async () => {
      mocks.listAvailableVisitSlots.mockResolvedValue({ slots: [SLOT] });
      const res = await app.inject({
        method: 'GET',
        url: `/api/v1/applications/${APPLICATION_ID}/visit-slots?visitType=home_check`,
        headers: ADOPTER,
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().data).toEqual([SLOT]);
      expect(mocks.listAvailableVisitSlots.mock.calls[0][0]).toEqual({
        applicationId: APPLICATION_ID,
        visitType: 'home_check',
      });
    });

    it('POST /applications/:id/visit-booking books the slot and returns the visit', async () => {
      mocks.bookVisitSlot.mockResolvedValue({ visit: VISIT });
      const res = await app.inject({
        method: 'POST',
        url: `/api/v1/applications/${APPLICATION_ID}/visit-booking`,
        headers: ADOPTER,
        payload: { slotId: SLOT_ID },
      });
      expect(res.statusCode).toBe(201);
      expect(res.json().data).toMatchObject({
        id: VISIT_ID,
        slotId: SLOT_ID,
        rescheduleCount: 1,
        status: 'scheduled',
      });
      expect(mocks.bookVisitSlot.mock.calls[0][0]).toEqual({
        applicationId: APPLICATION_ID,
        slotId: SLOT_ID,
      });
    });

    it('POST /visit-booking rejects a missing slot with 400', async () => {
      const res = await app.inject({
        method: 'POST',
        url: `/api/v1/applications/${APPLICATION_ID}/visit-booking`,
        headers: ADOPTER,
        payload: {},
      });
      expect(res.statusCode).toBe(400);
      expect(mocks.bookVisitSlot).not.toHaveBeenCalled();
    });

    it('maps a lost race to 409', async () => {
      mocks.bookVisitSlot.mockRejectedValue(
        Object.assign(new Error('just booked'), { code: grpcStatus.FAILED_PRECONDITION })
      );
      const res = await app.inject({
        method: 'POST',
        url: `/api/v1/applications/${APPLICATION_ID}/visit-booking`,
        headers: ADOPTER,
        payload: { slotId: SLOT_ID },
      });
      expect(res.statusCode).toBe(409);
    });

    it('PUT /visit-booking/:visitId reschedules with a reason', async () => {
      mocks.rescheduleVisitBooking.mockResolvedValue({ visit: VISIT });
      const res = await app.inject({
        method: 'PUT',
        url: `/api/v1/applications/${APPLICATION_ID}/visit-booking/${VISIT_ID}`,
        headers: ADOPTER,
        payload: { slotId: SLOT_ID, reason: 'Work shift changed' },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().data.id).toBe(VISIT_ID);
      expect(mocks.rescheduleVisitBooking.mock.calls[0][0]).toEqual({
        applicationId: APPLICATION_ID,
        visitId: VISIT_ID,
        slotId: SLOT_ID,
        reason: 'Work shift changed',
      });
    });

    it('PUT /visit-booking/:visitId rejects a missing or over-long reason with 400', async () => {
      for (const payload of [{ slotId: SLOT_ID }, { slotId: SLOT_ID, reason: 'x'.repeat(1001) }]) {
        const res = await app.inject({
          method: 'PUT',
          url: `/api/v1/applications/${APPLICATION_ID}/visit-booking/${VISIT_ID}`,
          headers: ADOPTER,
          payload,
        });
        expect(res.statusCode).toBe(400);
      }
      expect(mocks.rescheduleVisitBooking).not.toHaveBeenCalled();
    });

    it('POST /visit-booking/:visitId/cancel cancels with a reason', async () => {
      mocks.cancelVisitBooking.mockResolvedValue({ visit: { ...VISIT, status: 'cancelled' } });
      const res = await app.inject({
        method: 'POST',
        url: `/api/v1/applications/${APPLICATION_ID}/visit-booking/${VISIT_ID}/cancel`,
        headers: ADOPTER,
        payload: { reason: 'Moved house' },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().data.status).toBe('cancelled');
      expect(mocks.cancelVisitBooking.mock.calls[0][0]).toEqual({
        applicationId: APPLICATION_ID,
        visitId: VISIT_ID,
        reason: 'Moved house',
      });
    });

    it('does not echo a rejected reason back', async () => {
      const reason = `private-detail ${'x'.repeat(1001)}`;
      const res = await app.inject({
        method: 'POST',
        url: `/api/v1/applications/${APPLICATION_ID}/visit-booking/${VISIT_ID}/cancel`,
        headers: ADOPTER,
        payload: { reason },
      });
      expect(res.statusCode).toBe(400);
      expect(res.body).not.toContain('private-detail');
    });
  });

  describe('rescue check-ins (#1909)', () => {
    const URL = '/api/v1/rescues/rsc-1/check-ins';
    const STAFF_READER = { ...STAFF, 'x-user-permissions': 'applications.read' };
    const CHECK_IN = {
      checkInId: 'chk-1',
      applicationId: 'app-1',
      adopterId: 'usr-1',
      petId: 'pet-1',
      offsetDays: 21,
      dueAt: '2026-06-04T08:00:00.000Z',
      sentAt: '2026-06-04T09:00:00.000Z',
      respondedAt: '2026-06-05T10:00:00.000Z',
      mood: 'struggling',
      note: 'Barking at night',
    };

    it('GET returns the check-ins with answers, notes and pagination', async () => {
      mocks.listCheckIns.mockResolvedValue({ checkIns: [CHECK_IN], total: 41 });
      const res = await app.inject({ method: 'GET', url: URL, headers: STAFF_READER });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({
        data: [CHECK_IN],
        pagination: { page: 1, limit: 20, total: 41, totalPages: 3 },
      });
      expect(mocks.listCheckIns.mock.calls[0][0]).toEqual({
        rescueId: 'rsc-1',
        needsAttentionOnly: false,
        page: 1,
        limit: 20,
      });
    });

    it('GET shows unanswered fields as null', async () => {
      mocks.listCheckIns.mockResolvedValue({
        checkIns: [{ ...CHECK_IN, respondedAt: undefined, mood: undefined, note: undefined }],
        total: 1,
      });
      const res = await app.inject({ method: 'GET', url: URL, headers: STAFF_READER });
      expect(res.json().data[0]).toMatchObject({ respondedAt: null, mood: null, note: null });
    });

    it('GET forwards the needs-attention filter and paging', async () => {
      mocks.listCheckIns.mockResolvedValue({ checkIns: [], total: 0 });
      await app.inject({
        method: 'GET',
        url: `${URL}?needsAttention=true&page=2&limit=50`,
        headers: STAFF_READER,
      });
      expect(mocks.listCheckIns.mock.calls[0][0]).toEqual({
        rescueId: 'rsc-1',
        needsAttentionOnly: true,
        page: 2,
        limit: 50,
      });
    });

    it.each([
      ['a limit over 100', '?limit=101'],
      ['a page below 1', '?page=0'],
    ])('GET rejects %s with 400', async (_label, query) => {
      const res = await app.inject({ method: 'GET', url: `${URL}${query}`, headers: STAFF_READER });
      expect(res.statusCode).toBe(400);
      expect(mocks.listCheckIns).not.toHaveBeenCalled();
    });

    it('maps the service refusing another rescue’s staff to 403', async () => {
      mocks.listCheckIns.mockRejectedValue({
        code: grpcStatus.PERMISSION_DENIED,
        details: "'applications.read' required for this rescue",
      });
      const res = await app.inject({ method: 'GET', url: URL, headers: STAFF_READER });
      expect(res.statusCode).toBe(403);
    });
  });

  describe('check-in settings (#1906)', () => {
    const URL = '/api/v1/rescues/rsc-1/check-in-settings';

    it('GET returns the rescue’s settings', async () => {
      mocks.getCheckInSettings.mockResolvedValue({
        settings: { rescueId: 'rsc-1', enabled: true, offsetsDays: [3, 21, 90] },
      });
      const res = await app.inject({ method: 'GET', url: URL, headers: STAFF });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({
        data: { rescueId: 'rsc-1', enabled: true, offsetsDays: [3, 21, 90] },
      });
      expect(mocks.getCheckInSettings.mock.calls[0][0]).toEqual({ rescueId: 'rsc-1' });
    });

    it('PUT forwards enabled and offsets', async () => {
      mocks.updateCheckInSettings.mockResolvedValue({
        settings: { rescueId: 'rsc-1', enabled: true, offsetsDays: [7, 30] },
      });
      const res = await app.inject({
        method: 'PUT',
        url: URL,
        headers: STAFF,
        payload: { enabled: true, offsetsDays: [7, 30] },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().data.offsetsDays).toEqual([7, 30]);
      expect(mocks.updateCheckInSettings.mock.calls[0][0]).toEqual({
        rescueId: 'rsc-1',
        enabled: true,
        offsetsDays: [7, 30],
      });
    });

    it('PUT without offsets sends an empty list so the service applies its defaults', async () => {
      mocks.updateCheckInSettings.mockResolvedValue({
        settings: { rescueId: 'rsc-1', enabled: true, offsetsDays: [3, 21, 90] },
      });
      await app.inject({ method: 'PUT', url: URL, headers: STAFF, payload: { enabled: true } });
      expect(mocks.updateCheckInSettings.mock.calls[0][0]).toEqual({
        rescueId: 'rsc-1',
        enabled: true,
        offsetsDays: [],
      });
    });

    it('PUT requires enabled', async () => {
      const res = await app.inject({
        method: 'PUT',
        url: URL,
        headers: STAFF,
        payload: { offsetsDays: [3] },
      });
      expect(res.statusCode).toBe(400);
      expect(mocks.updateCheckInSettings).not.toHaveBeenCalled();
    });

    it('maps a service PERMISSION_DENIED to 403', async () => {
      mocks.updateCheckInSettings.mockRejectedValue({
        code: grpcStatus.PERMISSION_DENIED,
        details: "'rescues.update' required",
      });
      const res = await app.inject({
        method: 'PUT',
        url: URL,
        headers: STAFF,
        payload: { enabled: true },
      });
      expect(res.statusCode).toBe(403);
    });

    it('maps a service INVALID_ARGUMENT (bad offsets) to 400', async () => {
      mocks.updateCheckInSettings.mockRejectedValue({
        code: grpcStatus.INVALID_ARGUMENT,
        details: 'offsets_days must be unique and in ascending order',
      });
      const res = await app.inject({
        method: 'PUT',
        url: URL,
        headers: STAFF,
        payload: { enabled: true, offsetsDays: [90, 3] },
      });
      expect(res.statusCode).toBe(400);
    });
  });

  describe('landlord consent (#1935)', () => {
    const CONSENT = {
      applicationId: 'app-1',
      status: 'consent_uploaded',
      documentId: 'doc-1',
      updatedAt: '2026-07-01T10:00:00.000Z',
    };

    it('GET /:id/landlord-consent returns the record under data', async () => {
      mocks.getLandlordConsent.mockResolvedValue({ consent: CONSENT });
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/applications/app-1/landlord-consent',
        headers: ADOPTER,
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ success: true, data: CONSENT });
      expect(mocks.getLandlordConsent.mock.calls[0][0]).toEqual({ applicationId: 'app-1' });
    });

    it('PATCH /:id/landlord-consent forwards the status and document pointer', async () => {
      mocks.updateLandlordConsent.mockResolvedValue({ consent: CONSENT });
      const res = await app.inject({
        method: 'PATCH',
        url: '/api/v1/applications/app-1/landlord-consent',
        headers: ADOPTER,
        payload: { status: 'consent_uploaded', documentId: 'doc-1' },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().data.status).toBe('consent_uploaded');
      expect(mocks.updateLandlordConsent.mock.calls[0][0]).toEqual({
        applicationId: 'app-1',
        status: 'consent_uploaded',
        documentId: 'doc-1',
      });
    });

    it('PATCH /:id/landlord-consent rejects a status the API does not accept', async () => {
      const res = await app.inject({
        method: 'PATCH',
        url: '/api/v1/applications/app-1/landlord-consent',
        headers: ADOPTER,
        payload: { status: 'not_requested' },
      });
      expect(res.statusCode).toBe(400);
      expect(mocks.updateLandlordConsent).not.toHaveBeenCalled();
    });

    it('maps a service PERMISSION_DENIED to 403', async () => {
      mocks.updateLandlordConsent.mockRejectedValue({
        code: grpcStatus.PERMISSION_DENIED,
        details: 'denied',
      });
      const res = await app.inject({
        method: 'PATCH',
        url: '/api/v1/applications/app-1/landlord-consent',
        headers: ADOPTER,
        payload: { status: 'verified' },
      });
      expect(res.statusCode).toBe(403);
    });
  });

  describe('timeline (ADS-1139)', () => {
    const ENTRY = {
      entryId: 'evt-1',
      applicationId: 'app-1',
      fromStatus: ApplicationsV1.ApplicationStatus.APPLICATION_STATUS_SUBMITTED,
      toStatus: ApplicationsV1.ApplicationStatus.APPLICATION_STATUS_UNDER_REVIEW,
      actorUserId: 'staff-1',
      occurredAt: '2026-06-01T10:00:00.000Z',
    };
    const NOTE = {
      noteId: 'note-1',
      applicationId: 'app-1',
      title: 'Called applicant',
      description: 'Left a voicemail',
      noteType: 'general',
      metadataJson: '{}',
      createdBy: 'staff-1',
      createdAt: '2026-06-02T10:00:00.000Z',
    };

    it('GET /:id/timeline merges status transitions and notes chronologically', async () => {
      mocks.get.mockResolvedValue({ application: APP, timeline: [ENTRY] });
      mocks.listTimelineNotes.mockResolvedValue({ notes: [NOTE] });
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/applications/app-1/timeline',
        headers: STAFF,
      });
      expect(res.statusCode).toBe(200);
      expect(mocks.get.mock.calls[0][0]).toMatchObject({
        applicationId: 'app-1',
        includeTimeline: true,
      });
      const body = res.json() as { data: Array<{ id: string }> };
      expect(body.data.map(i => i.id)).toEqual(['evt-1', 'note-1']);
    });

    it('GET /:id/timeline/stats counts events by type', async () => {
      mocks.get.mockResolvedValue({ application: APP, timeline: [ENTRY] });
      mocks.listTimelineNotes.mockResolvedValue({ notes: [NOTE] });
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/applications/app-1/timeline/stats',
        headers: STAFF,
      });
      const body = res.json() as { totalEvents: number; eventTypeCounts: Record<string, number> };
      expect(body.totalEvents).toBe(2);
      expect(body.eventTypeCounts).toEqual({ status_change: 1, general: 1 });
    });

    it('POST /:id/timeline/notes stores a free-text note', async () => {
      mocks.addTimelineNote.mockResolvedValue({ note: NOTE });
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/applications/app-1/timeline/notes',
        headers: STAFF,
        payload: { title: 'Called applicant', description: 'Left a voicemail' },
      });
      expect(res.statusCode).toBe(201);
      expect(mocks.addTimelineNote.mock.calls[0][0]).toMatchObject({
        applicationId: 'app-1',
        title: 'Called applicant',
        description: 'Left a voicemail',
      });
    });

    it('POST /:id/timeline/events carries event_type through as note_type', async () => {
      mocks.addTimelineNote.mockResolvedValue({
        note: { ...NOTE, noteType: 'home_visit_scheduled' },
      });
      await app.inject({
        method: 'POST',
        url: '/api/v1/applications/app-1/timeline/events',
        headers: STAFF,
        payload: {
          event_type: 'home_visit_scheduled',
          title: 'Visit scheduled',
          description: 'Scheduled for Friday',
        },
      });
      expect(mocks.addTimelineNote.mock.calls[0][0]).toMatchObject({
        noteType: 'home_visit_scheduled',
      });
    });
  });

  describe('applicant profile (ADS-1140)', () => {
    it('GET /profile/application-preferences fills in defaults for unset keys', async () => {
      mocks.getApplicationPreferences.mockResolvedValue({
        preferencesJson: JSON.stringify({ quick_apply_enabled: true }),
      });
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/profile/application-preferences',
        headers: ADOPTER,
      });
      expect(res.json()).toEqual({
        auto_populate: true,
        quick_apply_enabled: true,
        completion_reminders: true,
      });
    });

    it('PUT /profile/application-preferences merges the patch and returns the full shape', async () => {
      mocks.updateApplicationPreferences.mockResolvedValue({
        preferencesJson: JSON.stringify({ auto_populate: false }),
      });
      const res = await app.inject({
        method: 'PUT',
        url: '/api/v1/profile/application-preferences',
        headers: ADOPTER,
        payload: { applicationPreferences: { auto_populate: false } },
      });
      expect(mocks.updateApplicationPreferences.mock.calls[0][0]).toEqual({
        preferencesPatchJson: JSON.stringify({ auto_populate: false }),
      });
      expect((res.json() as { auto_populate: boolean }).auto_populate).toBe(false);
    });

    it('GET /profile/completion composes completion status from the stored defaults', async () => {
      mocks.getApplicationDefaults.mockResolvedValue({
        defaultsJson: JSON.stringify({ personalInfo: { firstName: 'Ada' } }),
      });
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/profile/completion',
        headers: ADOPTER,
      });
      const body = res.json() as {
        completionStatus: { basic_info: boolean; overall_percentage: number };
        canQuickApply: boolean;
      };
      expect(body.completionStatus.basic_info).toBe(true);
      expect(body.completionStatus.overall_percentage).toBe(25);
      expect(body.canQuickApply).toBe(false);
    });

    it('GET /profile/pre-population returns the stored defaults flat (no envelope)', async () => {
      mocks.getApplicationDefaults.mockResolvedValue({
        defaultsJson: JSON.stringify({ personalInfo: { firstName: 'Ada' } }),
      });
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/profile/pre-population?petId=pet-1',
        headers: ADOPTER,
      });
      expect(res.json()).toEqual({ personalInfo: { firstName: 'Ada' } });
    });

    const FULL_DEFAULTS = {
      personalInfo: { firstName: 'Ada' },
      livingSituation: { housingType: 'house' },
      petExperience: { experienceLevel: 'some' },
      references: { personal: [{ name: 'Grace' }] },
    };

    it('POST /profile/quick-application 400s with missingFields when the profile is incomplete', async () => {
      mocks.getApplicationDefaults.mockResolvedValue({
        defaultsJson: JSON.stringify({ personalInfo: { firstName: 'Ada' } }),
      });
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/profile/quick-application',
        headers: ADOPTER,
        payload: { petId: 'pet-1' },
      });
      expect(res.statusCode).toBe(400);
      const body = res.json() as { data: { missingFields: string[] } };
      expect(body.data.missingFields).toEqual(['livingSituation', 'petExperience', 'references']);
      expect(mocks.startDraft).not.toHaveBeenCalled();
    });

    it('POST /profile/quick-application orchestrates the draft→answers→submit create path', async () => {
      mocks.getApplicationDefaults.mockResolvedValue({
        defaultsJson: JSON.stringify(FULL_DEFAULTS),
      });
      mocks.startDraft.mockResolvedValue({ application: { ...APP, version: 0 } });
      mocks.saveDraftAnswers.mockResolvedValue({ application: { ...APP, version: 1 } });
      mocks.submitDraft.mockResolvedValue({ application: { ...APP, version: 2 } });

      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/profile/quick-application',
        headers: ADOPTER,
        payload: { petId: 'pet-1' },
      });

      expect(res.statusCode).toBe(201);
      expect(mocks.startDraft.mock.calls[0][0]).toMatchObject({
        adopterId: 'usr-1',
        petId: 'pet-1',
      });
      expect(mocks.saveDraftAnswers.mock.calls[0][0]).toMatchObject({
        answersPatchJson: JSON.stringify(FULL_DEFAULTS),
      });
      const body = res.json() as {
        applicationId: string;
        prePopulationData: { defaults: unknown };
      };
      expect(body.applicationId).toBe('app-1');
      expect(body.prePopulationData.defaults).toEqual(FULL_DEFAULTS);
    });

    it('POST /profile/quick-application requires a petId', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/profile/quick-application',
        headers: ADOPTER,
        payload: {},
      });
      expect(res.statusCode).toBe(400);
      expect(mocks.getApplicationDefaults).not.toHaveBeenCalled();
    });
  });
});

// ADS-1192: the list route enriches each row with human-readable pet /
// applicant / rescue names by fanning out to the pets, auth and rescue
// clients. These fields must ALSO reach the client through the response
// schema (ADS-1184), so the assertions read them off the serialised JSON.
describe('GET /api/v1/applications name enrichment (ADS-1192)', () => {
  const SUBMITTED_APP = {
    applicationId: 'app-a',
    adopterId: 'usr-a',
    petId: 'pet-a',
    rescueId: 'rsc-a',
    status: ApplicationsV1.ApplicationStatus.APPLICATION_STATUS_SUBMITTED,
    answersJson: '{}',
    referencesJson: '[]',
    version: 1,
    createdAt: '2026-06-01T00:00:00.000Z',
    updatedAt: '2026-06-01T00:00:00.000Z',
  };

  const HEADERS = {
    'x-user-id': 'staff-1',
    'x-user-roles': 'admin',
    'x-user-permissions': 'applications.read',
  };

  function makeEnrichment(): {
    client: ApplicationsClient;
    listMock: ReturnType<typeof vi.fn>;
    petsClient: PetsClient;
    rescueClient: RescueClient;
    authClient: AuthClient;
    petGet: ReturnType<typeof vi.fn>;
    rescueGet: ReturnType<typeof vi.fn>;
    getApplicantProfile: ReturnType<typeof vi.fn>;
  } {
    const listMock = vi.fn();
    const client = { list: listMock, close: vi.fn() } as unknown as ApplicationsClient;
    const petGet = vi.fn();
    const rescueGet = vi.fn();
    const getApplicantProfile = vi.fn();
    const petsClient = { get: petGet } as unknown as PetsClient;
    const rescueClient = { get: rescueGet } as unknown as RescueClient;
    const authClient = { getApplicantProfile } as unknown as AuthClient;
    return {
      client,
      listMock,
      petsClient,
      rescueClient,
      authClient,
      petGet,
      rescueGet,
      getApplicantProfile,
    };
  }

  async function makeEnrichedApp(e: ReturnType<typeof makeEnrichment>): Promise<FastifyInstance> {
    const app = Fastify({ logger: false });
    await registerApplicationsRoutes(app, {
      client: e.client,
      petsClient: e.petsClient,
      rescueClient: e.rescueClient,
      authClient: e.authClient,
    });
    return app;
  }

  it('attaches + serialises userName/userEmail/petName/petType/rescueName', async () => {
    const e = makeEnrichment();
    e.listMock.mockResolvedValue({ applications: [SUBMITTED_APP], total: 1 });
    e.petGet.mockResolvedValue({
      pet: {
        petId: 'pet-a',
        name: 'Rex',
        type: PetsV1.PetType.PET_TYPE_DOG,
        extraJson: JSON.stringify({ breed: 'Labrador Retriever' }),
      },
    });
    e.getApplicantProfile.mockResolvedValue({
      userId: 'usr-a',
      firstName: 'Jane',
      lastName: 'Doe',
      email: 'jane@example.com',
    });
    e.rescueGet.mockResolvedValue({ rescue: { rescueId: 'rsc-a', name: 'Happy Paws' } });

    const app = await makeEnrichedApp(e);
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/applications',
        headers: HEADERS,
      });
      expect(res.statusCode).toBe(200);
      const body = res.json() as { data: Array<Record<string, unknown>> };
      expect(body.data[0]).toMatchObject({
        id: 'app-a',
        userName: 'Jane Doe',
        userEmail: 'jane@example.com',
        petName: 'Rex',
        petType: 'dog',
        petBreed: 'Labrador Retriever',
        rescueName: 'Happy Paws',
      });
    } finally {
      await app.close();
    }
  });

  it('names the pet and rescue on a single fetched application', async () => {
    const e = makeEnrichment();
    const getMock = vi.fn().mockResolvedValue({ application: SUBMITTED_APP });
    e.petGet.mockResolvedValue({
      pet: { petId: 'pet-a', name: 'Rex', type: PetsV1.PetType.PET_TYPE_DOG },
    });
    e.rescueGet.mockResolvedValue({ rescue: { rescueId: 'rsc-a', name: 'Happy Paws' } });

    const app = await makeEnrichedApp({
      ...e,
      client: { get: getMock, close: vi.fn() } as unknown as ApplicationsClient,
    });
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/applications/app-a',
        headers: HEADERS,
      });
      expect(res.statusCode).toBe(200);
      const body = res.json() as { data: Record<string, unknown> };
      expect(body.data).toMatchObject({ id: 'app-a', petName: 'Rex', rescueName: 'Happy Paws' });
    } finally {
      await app.close();
    }
  });

  it('looks the applicant up by application id, so rescue staff can see who applied', async () => {
    const e = makeEnrichment();
    e.listMock.mockResolvedValue({ applications: [SUBMITTED_APP], total: 1 });
    e.getApplicantProfile.mockResolvedValue({
      userId: 'usr-a',
      firstName: 'Jane',
      lastName: 'Doe',
      email: 'jane@example.com',
    });

    const app = await makeEnrichedApp(e);
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/applications',
        headers: HEADERS,
      });
      expect(res.statusCode).toBe(200);
      expect(e.getApplicantProfile).toHaveBeenCalledWith(
        { applicationId: 'app-a', userId: 'usr-a' },
        expect.anything()
      );
    } finally {
      await app.close();
    }
  });

  it('dedupes lookups by id across the page', async () => {
    const e = makeEnrichment();
    // Second row shares the same pet / applicant / rescue ids.
    const second = { ...SUBMITTED_APP, applicationId: 'app-b' };
    e.listMock.mockResolvedValue({ applications: [SUBMITTED_APP, second], total: 2 });
    e.petGet.mockResolvedValue({
      pet: { petId: 'pet-a', name: 'Rex', type: PetsV1.PetType.PET_TYPE_DOG },
    });
    e.getApplicantProfile.mockResolvedValue({
      userId: 'usr-a',
      firstName: 'Jane',
      lastName: '',
      email: 'jane@example.com',
    });
    e.rescueGet.mockResolvedValue({ rescue: { rescueId: 'rsc-a', name: 'Happy Paws' } });

    const app = await makeEnrichedApp(e);
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/applications',
        headers: HEADERS,
      });
      expect(res.statusCode).toBe(200);
      expect(e.petGet).toHaveBeenCalledTimes(1);
      expect(e.rescueGet).toHaveBeenCalledTimes(1);
      // Applicant lookups are authorised per application, so they are not
      // deduped by user id.
      expect(e.getApplicantProfile).toHaveBeenCalledTimes(2);
      const body = res.json() as { data: Array<Record<string, unknown>> };
      expect(body.data).toHaveLength(2);
      expect(body.data[1]).toMatchObject({ id: 'app-b', petName: 'Rex', rescueName: 'Happy Paws' });
    } finally {
      await app.close();
    }
  });

  it('tolerates a per-lookup failure, leaving that name empty', async () => {
    const e = makeEnrichment();
    e.listMock.mockResolvedValue({ applications: [SUBMITTED_APP], total: 1 });
    e.petGet.mockRejectedValue(new Error('pets down'));
    e.getApplicantProfile.mockResolvedValue({
      userId: 'usr-a',
      firstName: 'Jane',
      lastName: 'Doe',
      email: 'jane@example.com',
    });
    e.rescueGet.mockResolvedValue({ rescue: { rescueId: 'rsc-a', name: 'Happy Paws' } });

    const app = await makeEnrichedApp(e);
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/applications',
        headers: HEADERS,
      });
      expect(res.statusCode).toBe(200);
      const body = res.json() as { data: Array<Record<string, unknown>> };
      expect(body.data[0]).toMatchObject({
        petName: '',
        petType: '',
        userName: 'Jane Doe',
        rescueName: 'Happy Paws',
      });
    } finally {
      await app.close();
    }
  });

  it('degrades to empty names when the enrichment clients are unwired', async () => {
    const listMock = vi.fn().mockResolvedValue({ applications: [SUBMITTED_APP], total: 1 });
    const client = { list: listMock, close: vi.fn() } as unknown as ApplicationsClient;
    const app = Fastify({ logger: false });
    await registerApplicationsRoutes(app, { client });
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/applications',
        headers: HEADERS,
      });
      expect(res.statusCode).toBe(200);
      const body = res.json() as { data: Array<Record<string, unknown>> };
      expect(body.data[0]).toMatchObject({
        id: 'app-a',
        userName: '',
        userEmail: '',
        petName: '',
        petType: '',
        rescueName: '',
      });
    } finally {
      await app.close();
    }
  });
});
