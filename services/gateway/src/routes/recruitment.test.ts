import { status } from '@grpc/grpc-js';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { RescueV1 } from '@adopt-dont-shop/proto';

import type { RescueClient } from '../grpc-clients/rescue-client.js';

import { registerRecruitmentRoutes } from './recruitment.js';

const RESCUE_ID = '11111111-1111-4111-8111-111111111111';
const APPLICATION_ID = '33333333-3333-4333-8333-333333333333';
const HEADERS = { 'x-user-id': 'usr-1', 'x-user-roles': 'adopter' };

const ANSWERS = {
  reason: 'I have a spare room.',
  experience: 'Fostered kittens.',
  hasOtherPets: true,
  hasChildren: false,
  speciesComfort: ['cat'],
  availability: 'Evenings.',
};

const APPLICATION: RescueV1.RecruitmentApplication = {
  applicationId: APPLICATION_ID,
  rescueId: RESCUE_ID,
  userId: 'usr-1',
  kind: RescueV1.RecruitmentKind.RECRUITMENT_KIND_FOSTER,
  status: RescueV1.RecruitmentStatus.RECRUITMENT_STATUS_SUBMITTED,
  answersJson: JSON.stringify(ANSWERS),
  createdAt: '2026-06-01T10:00:00Z',
  updatedAt: '2026-06-01T10:00:00Z',
};

function makeClient() {
  const submitRecruitmentApplication = vi.fn();
  const listRecruitmentApplications = vi.fn();
  const listMyRecruitmentApplications = vi.fn();
  const decideRecruitmentApplication = vi.fn();
  const setRecruitmentAcceptance = vi.fn();
  const client = {
    submitRecruitmentApplication,
    listRecruitmentApplications,
    listMyRecruitmentApplications,
    decideRecruitmentApplication,
    setRecruitmentAcceptance,
  } as unknown as RescueClient;
  return {
    client,
    submitRecruitmentApplication,
    listRecruitmentApplications,
    listMyRecruitmentApplications,
    decideRecruitmentApplication,
    setRecruitmentAcceptance,
  };
}

describe('recruitment routes', () => {
  let m: ReturnType<typeof makeClient>;
  let app: FastifyInstance;

  beforeEach(async () => {
    m = makeClient();
    app = Fastify({ logger: false });
    await registerRecruitmentRoutes(app, { client: m.client });
  });

  afterEach(async () => {
    await app.close();
  });

  describe('POST /api/v1/rescues/:rescueId/recruitment-applications', () => {
    const submit = (payload: unknown) =>
      app.inject({
        method: 'POST',
        url: `/api/v1/rescues/${RESCUE_ID}/recruitment-applications`,
        headers: HEADERS,
        payload: payload as Record<string, unknown>,
      });

    it('submits the answers and returns the application with readable tokens', async () => {
      m.submitRecruitmentApplication.mockResolvedValueOnce({ application: APPLICATION });

      const res = await submit({ kind: 'foster', answers: ANSWERS });

      expect(res.statusCode).toBe(201);
      expect(JSON.parse(res.body).data).toMatchObject({
        applicationId: APPLICATION_ID,
        kind: 'foster',
        status: 'submitted',
        answers: ANSWERS,
      });
      expect(m.submitRecruitmentApplication.mock.calls[0][0]).toEqual({
        rescueId: RESCUE_ID,
        kind: RescueV1.RecruitmentKind.RECRUITMENT_KIND_FOSTER,
        answersJson: JSON.stringify(ANSWERS),
      });
    });

    it('maps a rescue that is not accepting to a 4xx precondition failure', async () => {
      m.submitRecruitmentApplication.mockRejectedValueOnce({
        code: status.FAILED_PRECONDITION,
        details: 'rescue is not accepting foster applications',
      });

      const res = await submit({ kind: 'foster', answers: ANSWERS });

      expect(res.statusCode).toBeGreaterThanOrEqual(400);
      expect(res.statusCode).toBeLessThan(500);
    });

    it('maps a repeat application to 409', async () => {
      m.submitRecruitmentApplication.mockRejectedValueOnce({
        code: status.ALREADY_EXISTS,
        details: 'already applied',
      });

      expect((await submit({ kind: 'foster', answers: ANSWERS })).statusCode).toBe(409);
    });

    it('rejects an unknown kind before calling the service', async () => {
      const res = await submit({ kind: 'groomer', answers: ANSWERS });

      expect(res.statusCode).toBe(400);
      expect(m.submitRecruitmentApplication).not.toHaveBeenCalled();
    });

    it('rejects a body with no answers before calling the service', async () => {
      const res = await submit({ kind: 'foster' });

      expect(res.statusCode).toBe(400);
      expect(m.submitRecruitmentApplication).not.toHaveBeenCalled();
    });
  });

  describe('GET /api/v1/rescues/:rescueId/recruitment-applications', () => {
    it('lists the rescue applications, passing the filters through', async () => {
      m.listRecruitmentApplications.mockResolvedValueOnce({ applications: [APPLICATION] });

      const res = await app.inject({
        method: 'GET',
        url: `/api/v1/rescues/${RESCUE_ID}/recruitment-applications?kind=volunteer&status=submitted`,
        headers: HEADERS,
      });

      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body).data).toHaveLength(1);
      expect(m.listRecruitmentApplications.mock.calls[0][0]).toEqual({
        rescueId: RESCUE_ID,
        kindFilter: RescueV1.RecruitmentKind.RECRUITMENT_KIND_VOLUNTEER,
        statusFilter: RescueV1.RecruitmentStatus.RECRUITMENT_STATUS_SUBMITTED,
      });
    });

    it('maps staff of another rescue (PERMISSION_DENIED) to 403', async () => {
      m.listRecruitmentApplications.mockRejectedValueOnce({
        code: status.PERMISSION_DENIED,
        details: 'no',
      });

      const res = await app.inject({
        method: 'GET',
        url: `/api/v1/rescues/${RESCUE_ID}/recruitment-applications`,
        headers: HEADERS,
      });

      expect(res.statusCode).toBe(403);
    });

    it('rejects an unknown status filter', async () => {
      const res = await app.inject({
        method: 'GET',
        url: `/api/v1/rescues/${RESCUE_ID}/recruitment-applications?status=maybe`,
        headers: HEADERS,
      });

      expect(res.statusCode).toBe(400);
    });
  });

  describe('GET /api/v1/recruitment-applications/mine', () => {
    it("returns the caller's own applications with readable tokens", async () => {
      m.listMyRecruitmentApplications.mockResolvedValueOnce({ applications: [APPLICATION] });

      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/recruitment-applications/mine',
        headers: HEADERS,
      });

      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body).data).toEqual([
        expect.objectContaining({
          applicationId: APPLICATION_ID,
          rescueId: RESCUE_ID,
          kind: 'foster',
          status: 'submitted',
        }),
      ]);
      expect(m.listMyRecruitmentApplications.mock.calls[0][0]).toEqual({ rescueId: undefined });
    });

    it('narrows to one rescue when asked', async () => {
      m.listMyRecruitmentApplications.mockResolvedValueOnce({ applications: [] });

      const res = await app.inject({
        method: 'GET',
        url: `/api/v1/recruitment-applications/mine?rescueId=${RESCUE_ID}`,
        headers: HEADERS,
      });

      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body).data).toEqual([]);
      expect(m.listMyRecruitmentApplications.mock.calls[0][0]).toEqual({ rescueId: RESCUE_ID });
    });

    it('maps a malformed rescue id (INVALID_ARGUMENT) to 400', async () => {
      m.listMyRecruitmentApplications.mockRejectedValueOnce({
        code: status.INVALID_ARGUMENT,
        details: 'rescue_id must be a valid id',
      });

      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/recruitment-applications/mine?rescueId=nope',
        headers: HEADERS,
      });

      expect(res.statusCode).toBe(400);
    });
  });

  describe('POST /api/v1/recruitment-applications/:applicationId/decision', () => {
    const decide = (payload: Record<string, unknown>) =>
      app.inject({
        method: 'POST',
        url: `/api/v1/recruitment-applications/${APPLICATION_ID}/decision`,
        headers: HEADERS,
        payload,
      });

    it('records the decision and note', async () => {
      m.decideRecruitmentApplication.mockResolvedValueOnce({
        application: {
          ...APPLICATION,
          status: RescueV1.RecruitmentStatus.RECRUITMENT_STATUS_DECLINED,
        },
      });

      const res = await decide({ decision: 'declined', note: 'No capacity.' });

      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body).data.status).toBe('declined');
      expect(m.decideRecruitmentApplication.mock.calls[0][0]).toEqual({
        applicationId: APPLICATION_ID,
        decision: RescueV1.RecruitmentStatus.RECRUITMENT_STATUS_DECLINED,
        decisionNote: 'No capacity.',
      });
    });

    it('rejects a decision other than approved or declined', async () => {
      const res = await decide({ decision: 'withdrawn' });

      expect(res.statusCode).toBe(400);
      expect(m.decideRecruitmentApplication).not.toHaveBeenCalled();
    });

    it('maps a missing application to 404', async () => {
      m.decideRecruitmentApplication.mockRejectedValueOnce({
        code: status.NOT_FOUND,
        details: 'missing',
      });

      expect((await decide({ decision: 'approved' })).statusCode).toBe(404);
    });
  });

  describe('PUT /api/v1/rescues/:rescueId/recruitment-acceptance', () => {
    it('passes only the switches that were sent and returns both', async () => {
      m.setRecruitmentAcceptance.mockResolvedValueOnce({
        acceptsFosterApplications: true,
        acceptsVolunteerApplications: false,
      });

      const res = await app.inject({
        method: 'PUT',
        url: `/api/v1/rescues/${RESCUE_ID}/recruitment-acceptance`,
        headers: HEADERS,
        payload: { acceptsFosterApplications: true },
      });

      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body).data).toEqual({
        acceptsFosterApplications: true,
        acceptsVolunteerApplications: false,
      });
      expect(m.setRecruitmentAcceptance.mock.calls[0][0]).toEqual({
        rescueId: RESCUE_ID,
        acceptsFosterApplications: true,
        acceptsVolunteerApplications: undefined,
      });
    });
  });
});
