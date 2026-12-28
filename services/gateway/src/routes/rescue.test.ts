import { status as grpcStatus } from '@grpc/grpc-js';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  RescueV1,
  type CreateRescueResponse,
  type GetRescueResponse,
  type InviteStaffResponse,
  type ListRescuesResponse,
  type Rescue,
  type UpdateRescueResponse,
  type VerifyRescueResponse,
} from '@adopt-dont-shop/proto';

import type { RescueClient } from '../grpc-clients/rescue-client.js';

import { registerRescueRoutes } from './rescue.js';
import { stubClient } from '../../test/helpers/stub-client.js';

function makeClient(): {
  client: RescueClient;
  createMock: ReturnType<typeof vi.fn>;
  getMock: ReturnType<typeof vi.fn>;
  listMock: ReturnType<typeof vi.fn>;
  updateMock: ReturnType<typeof vi.fn>;
  verifyMock: ReturnType<typeof vi.fn>;
  inviteStaffMock: ReturnType<typeof vi.fn>;
  listQuestionsMock: ReturnType<typeof vi.fn>;
  createQuestionMock: ReturnType<typeof vi.fn>;
  updateQuestionMock: ReturnType<typeof vi.fn>;
  reorderQuestionsMock: ReturnType<typeof vi.fn>;
  deleteQuestionMock: ReturnType<typeof vi.fn>;
} {
  const createMock = vi.fn();
  const getMock = vi.fn();
  const listMock = vi.fn();
  const updateMock = vi.fn();
  const verifyMock = vi.fn();
  const inviteStaffMock = vi.fn();
  const listQuestionsMock = vi.fn();
  const createQuestionMock = vi.fn();
  const updateQuestionMock = vi.fn();
  const reorderQuestionsMock = vi.fn();
  const deleteQuestionMock = vi.fn();
  const client = stubClient<RescueClient>({
    create: createMock,
    get: getMock,
    list: listMock,
    update: updateMock,
    verify: verifyMock,
    inviteStaff: inviteStaffMock,
    // Staff/foster/invitation methods unused by these route tests.
    getMyStaffMembership: vi.fn(),
    listStaffMembers: vi.fn(),
    createFosterPlacement: vi.fn(),
    listFosterPlacements: vi.fn(),
    getFosterPlacement: vi.fn(),
    endFosterPlacement: vi.fn(),
    getInvitationByToken: vi.fn(),
    listApplicationQuestions: listQuestionsMock,
    createApplicationQuestion: createQuestionMock,
    updateApplicationQuestion: updateQuestionMock,
    reorderApplicationQuestions: reorderQuestionsMock,
    deleteApplicationQuestion: deleteQuestionMock,
    close: vi.fn(),
  });
  return {
    client,
    createMock,
    getMock,
    listMock,
    updateMock,
    verifyMock,
    inviteStaffMock,
    listQuestionsMock,
    createQuestionMock,
    updateQuestionMock,
    reorderQuestionsMock,
    deleteQuestionMock,
  };
}

async function makeApp(client: RescueClient): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  await registerRescueRoutes(app, { client });
  return app;
}

const RESCUE_FIXTURE: Rescue = {
  rescueId: 'rsc-1',
  name: 'Pawsome',
  email: 'hi@p.example',
  address: '1 High St',
  city: 'London',
  postcode: 'SW1A 1AA',
  country: 'GB',
  contactPerson: 'Alex',
  status: RescueV1.RescueStatus.RESCUE_STATUS_VERIFIED,
  settingsJson: '{}',
  plan: 'free',
  planOverride: false,
  createdAt: '2026-06-01T00:00:00Z',
  updatedAt: '2026-06-01T00:00:00Z',
};

describe('GET /api/v1/rescue', () => {
  let app: FastifyInstance;
  let listMock: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    const m = makeClient();
    listMock = m.listMock;
    app = await makeApp(m.client);
  });

  afterEach(async () => {
    await app.close();
  });

  it('lists rescues and parses the canonical status filter', async () => {
    const listRes: ListRescuesResponse = { rescues: [RESCUE_FIXTURE], nextCursor: 'cur' };
    listMock.mockResolvedValueOnce(listRes);

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/rescue?status=verified&limit=10',
      headers: { 'x-user-id': 'usr-1', 'x-user-roles': 'adopter' },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json() as { rescues: unknown[]; nextCursor?: string };
    expect(body.rescues).toHaveLength(1);
    expect(body.nextCursor).toBe('cur');
    const [req] = listMock.mock.calls[0];
    expect(req.statusFilter).toBe(RescueV1.RescueStatus.RESCUE_STATUS_VERIFIED);
    expect(req.limit).toBe(10);
  });

  it('coerces an unknown status to UNSPECIFIED', async () => {
    listMock.mockResolvedValueOnce({ rescues: [] });
    await app.inject({ method: 'GET', url: '/api/v1/rescue?status=not_a_status' });
    const [req] = listMock.mock.calls[0];
    expect(req.statusFilter).toBe(RescueV1.RescueStatus.RESCUE_STATUS_UNSPECIFIED);
  });

  it('maps INVALID_ARGUMENT → 400', async () => {
    listMock.mockRejectedValueOnce(
      Object.assign(new Error('bad filter'), {
        code: grpcStatus.INVALID_ARGUMENT,
        details: 'bad filter',
      })
    );
    const res = await app.inject({ method: 'GET', url: '/api/v1/rescue?limit=50' });
    expect(res.statusCode).toBe(400);
  });

  it('rejects limit > 100 at the gateway without calling the service', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/rescue?limit=200' });
    expect(res.statusCode).toBe(400);
    expect(listMock).not.toHaveBeenCalled();
  });

  it('rejects a non-numeric limit at the gateway', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/rescue?limit=abc' });
    expect(res.statusCode).toBe(400);
    expect(listMock).not.toHaveBeenCalled();
  });
});

describe('GET /api/v1/rescue/:id', () => {
  it('threads the path param and returns the rescue', async () => {
    const { client, getMock } = makeClient();
    const app = await makeApp(client);
    try {
      const getRes: GetRescueResponse = { rescue: RESCUE_FIXTURE };
      getMock.mockResolvedValueOnce(getRes);
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/rescue/rsc-1',
        headers: { 'x-user-id': 'usr-1', 'x-user-roles': 'adopter' },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json() as { rescue: { rescueId: string } };
      expect(body.rescue.rescueId).toBe('rsc-1');
      const [req, metadata] = getMock.mock.calls[0];
      expect(req.rescueId).toBe('rsc-1');
      expect(metadata.get('x-user-id')[0]).toBe('usr-1');
    } finally {
      await app.close();
    }
  });

  it('maps NOT_FOUND → 404', async () => {
    const { client, getMock } = makeClient();
    const app = await makeApp(client);
    try {
      getMock.mockRejectedValueOnce(
        Object.assign(new Error('gone'), {
          code: grpcStatus.NOT_FOUND,
          details: 'rescue ghost not found',
        })
      );
      const res = await app.inject({ method: 'GET', url: '/api/v1/rescue/ghost' });
      expect(res.statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });
});

describe('POST /api/v1/rescue', () => {
  it('returns 201 + threads body fields into the gRPC request', async () => {
    const { client, createMock } = makeClient();
    const app = await makeApp(client);
    try {
      const createRes: CreateRescueResponse = { rescue: RESCUE_FIXTURE };
      createMock.mockResolvedValueOnce(createRes);

      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/rescue',
        headers: { 'x-user-id': 'usr-admin', 'x-user-roles': 'admin' },
        payload: {
          name: 'Pawsome',
          email: 'hi@p.example',
          address: '1 High St',
          city: 'London',
          postcode: 'SW1A 1AA',
          contactPerson: 'Alex',
        },
      });

      expect(res.statusCode).toBe(201);
      const [req] = createMock.mock.calls[0];
      expect(req.name).toBe('Pawsome');
      expect(req.email).toBe('hi@p.example');
    } finally {
      await app.close();
    }
  });

  it('maps PERMISSION_DENIED → 403', async () => {
    const { client, createMock } = makeClient();
    const app = await makeApp(client);
    try {
      createMock.mockRejectedValueOnce(
        Object.assign(new Error('nope'), {
          code: grpcStatus.PERMISSION_DENIED,
          details: 'rescues.create required',
        })
      );
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/rescue',
        payload: { name: 'Pawsome', email: 'hi@p.example' },
      });
      expect(res.statusCode).toBe(403);
    } finally {
      await app.close();
    }
  });

  it('accepts an https:// website and threads it into the gRPC request', async () => {
    const { client, createMock } = makeClient();
    const app = await makeApp(client);
    try {
      createMock.mockResolvedValueOnce({ rescue: RESCUE_FIXTURE } as CreateRescueResponse);
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/rescue',
        payload: {
          name: 'Pawsome',
          email: 'hi@p.example',
          address: '1 High St',
          city: 'London',
          postcode: 'SW1A 1AA',
          contactPerson: 'Alex',
          website: 'https://pawsome.example.com',
        },
      });
      expect(res.statusCode).toBe(201);
      const [req] = createMock.mock.calls[0];
      expect(req.website).toBe('https://pawsome.example.com');
    } finally {
      await app.close();
    }
  });

  it('rejects a javascript: website with 400 and does not call gRPC (ADS-1292)', async () => {
    const { client, createMock } = makeClient();
    const app = await makeApp(client);
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/rescue',
        payload: {
          name: 'Pawsome',
          email: 'hi@p.example',
          address: '1 High St',
          city: 'London',
          postcode: 'SW1A 1AA',
          contactPerson: 'Alex',
          website: 'javascript:alert(document.cookie)',
        },
      });
      expect(res.statusCode).toBe(400);
      expect(createMock).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it('rejects a plain http:// website with 400 (https only) (ADS-1292)', async () => {
    const { client, createMock } = makeClient();
    const app = await makeApp(client);
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/rescue',
        payload: {
          name: 'Pawsome',
          email: 'hi@p.example',
          address: '1 High St',
          city: 'London',
          postcode: 'SW1A 1AA',
          contactPerson: 'Alex',
          website: 'http://pawsome.example.com',
        },
      });
      expect(res.statusCode).toBe(400);
      expect(createMock).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });
});

describe('PATCH /api/v1/rescue/:id', () => {
  it('threads path param + body fields', async () => {
    const { client, updateMock } = makeClient();
    const app = await makeApp(client);
    try {
      const updateRes: UpdateRescueResponse = { rescue: { ...RESCUE_FIXTURE, name: 'Pawsome 2' } };
      updateMock.mockResolvedValueOnce(updateRes);
      const res = await app.inject({
        method: 'PATCH',
        url: '/api/v1/rescue/rsc-1',
        payload: { name: 'Pawsome 2' },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json() as { rescue: { name: string } };
      expect(body.rescue.name).toBe('Pawsome 2');
      const [req] = updateMock.mock.calls[0];
      expect(req.rescueId).toBe('rsc-1');
      expect(req.name).toBe('Pawsome 2');
    } finally {
      await app.close();
    }
  });

  it('forwards only documented fields, dropping undeclared body props (ADS-1206)', async () => {
    const { client, updateMock } = makeClient();
    const app = await makeApp(client);
    try {
      updateMock.mockResolvedValueOnce({ rescue: RESCUE_FIXTURE } as UpdateRescueResponse);
      const res = await app.inject({
        method: 'PATCH',
        url: '/api/v1/rescue/rsc-1',
        payload: {
          name: 'Pawsome 2',
          contactEmail: 'new@example.com',
          // Undeclared on the PATCH route schema — must not reach the service:
          settingsJson: '{"evil":true}',
          expectedVersion: 99,
          somethingArbitrary: 'nope',
        },
      });
      expect(res.statusCode).toBe(200);
      const [req] = updateMock.mock.calls[0];
      // Documented fields are forwarded…
      expect(req.rescueId).toBe('rsc-1');
      expect(req.name).toBe('Pawsome 2');
      expect(req.contactEmail).toBe('new@example.com');
      // …undeclared ones are dropped, not spread through to the gRPC request.
      expect(req.settingsJson).toBeUndefined();
      expect(req.expectedVersion).toBeUndefined();
      expect(req.somethingArbitrary).toBeUndefined();
    } finally {
      await app.close();
    }
  });

  it('accepts an https:// website on update', async () => {
    const { client, updateMock } = makeClient();
    const app = await makeApp(client);
    try {
      updateMock.mockResolvedValueOnce({ rescue: RESCUE_FIXTURE } as UpdateRescueResponse);
      const res = await app.inject({
        method: 'PATCH',
        url: '/api/v1/rescue/rsc-1',
        payload: { website: 'https://pawsome.example.com' },
      });
      expect(res.statusCode).toBe(200);
      const [req] = updateMock.mock.calls[0];
      expect(req.website).toBe('https://pawsome.example.com');
    } finally {
      await app.close();
    }
  });

  it('forwards a valid https donationUrl on update', async () => {
    const { client, updateMock } = makeClient();
    const app = await makeApp(client);
    try {
      updateMock.mockResolvedValueOnce({ rescue: RESCUE_FIXTURE } as UpdateRescueResponse);
      const res = await app.inject({
        method: 'PATCH',
        url: '/api/v1/rescue/rsc-1',
        payload: { donationUrl: 'https://www.justgiving.com/pawsome' },
      });
      expect(res.statusCode).toBe(200);
      expect(updateMock.mock.calls[0][0].donationUrl).toBe('https://www.justgiving.com/pawsome');
    } finally {
      await app.close();
    }
  });

  it('treats an empty donationUrl on update as removing the link', async () => {
    const { client, updateMock } = makeClient();
    const app = await makeApp(client);
    try {
      updateMock.mockResolvedValueOnce({ rescue: RESCUE_FIXTURE } as UpdateRescueResponse);
      const res = await app.inject({
        method: 'PATCH',
        url: '/api/v1/rescue/rsc-1',
        payload: { donationUrl: '' },
      });
      expect(res.statusCode).toBe(200);
      expect(updateMock.mock.calls[0][0].donationUrl).toBe('');
    } finally {
      await app.close();
    }
  });

  it.each([
    ['http', 'http://example.org/donate'],
    ['javascript:', 'javascript:alert(1)'],
    ['credentials', 'https://user:pw@example.org/donate'],
  ])('rejects a donationUrl using %s on update with 400', async (_label, donationUrl) => {
    const { client, updateMock } = makeClient();
    const app = await makeApp(client);
    try {
      const res = await app.inject({
        method: 'PATCH',
        url: '/api/v1/rescue/rsc-1',
        payload: { donationUrl },
      });
      expect(res.statusCode).toBe(400);
      expect(updateMock).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it('returns the stored donationUrl in the update response', async () => {
    const { client, updateMock } = makeClient();
    const app = await makeApp(client);
    try {
      updateMock.mockResolvedValueOnce({
        rescue: { ...RESCUE_FIXTURE, donationUrl: 'https://example.org/donate' },
      } as UpdateRescueResponse);
      const res = await app.inject({
        method: 'PATCH',
        url: '/api/v1/rescue/rsc-1',
        payload: { name: 'Pawsome' },
      });
      expect((res.json() as { rescue: { donationUrl?: string } }).rescue.donationUrl).toBe(
        'https://example.org/donate'
      );
    } finally {
      await app.close();
    }
  });

  it('rejects a javascript: website on update with 400 and does not call gRPC (ADS-1292)', async () => {
    const { client, updateMock } = makeClient();
    const app = await makeApp(client);
    try {
      const res = await app.inject({
        method: 'PATCH',
        url: '/api/v1/rescue/rsc-1',
        payload: { website: 'javascript:alert(document.cookie)' },
      });
      expect(res.statusCode).toBe(400);
      expect(updateMock).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it('rejects a control-character-obfuscated javascript: website on update with 400 (ADS-1292)', async () => {
    const { client, updateMock } = makeClient();
    const app = await makeApp(client);
    try {
      const res = await app.inject({
        method: 'PATCH',
        url: '/api/v1/rescue/rsc-1',
        payload: { website: 'java\tscript:alert(document.cookie)' },
      });
      expect(res.statusCode).toBe(400);
      expect(updateMock).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });
});

describe('POST /api/v1/rescue/:id/verify', () => {
  let app: FastifyInstance;
  let verifyMock: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    const m = makeClient();
    verifyMock = m.verifyMock;
    app = await makeApp(m.client);
  });

  afterEach(async () => {
    await app.close();
  });

  it('parses the canonical status string and verification source', async () => {
    const verifyRes: VerifyRescueResponse = {
      rescue: { ...RESCUE_FIXTURE, status: RescueV1.RescueStatus.RESCUE_STATUS_VERIFIED },
    };
    verifyMock.mockResolvedValueOnce(verifyRes);

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/rescue/rsc-1/verify',
      payload: { toStatus: 'verified', verificationSource: 'companies_house' },
    });

    expect(res.statusCode).toBe(200);
    const [req] = verifyMock.mock.calls[0];
    expect(req.rescueId).toBe('rsc-1');
    expect(req.toStatus).toBe(RescueV1.RescueStatus.RESCUE_STATUS_VERIFIED);
    expect(req.verificationSource).toBe(
      RescueV1.RescueVerificationSource.RESCUE_VERIFICATION_SOURCE_COMPANIES_HOUSE
    );
  });

  it('accepts the SCREAMING proto form too', async () => {
    verifyMock.mockResolvedValueOnce({ rescue: RESCUE_FIXTURE });
    await app.inject({
      method: 'POST',
      url: '/api/v1/rescue/rsc-1/verify',
      payload: { toStatus: 'RESCUE_STATUS_REJECTED', failureReason: 'no docs' },
    });
    const [req] = verifyMock.mock.calls[0];
    expect(req.toStatus).toBe(RescueV1.RescueStatus.RESCUE_STATUS_REJECTED);
    expect(req.failureReason).toBe('no docs');
  });

  it('maps INVALID_ARGUMENT → 400 on illegal transition', async () => {
    verifyMock.mockRejectedValueOnce(
      Object.assign(new Error('illegal'), {
        code: grpcStatus.INVALID_ARGUMENT,
        details: 'illegal status transition verified → rejected',
      })
    );
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/rescue/rsc-1/verify',
      payload: { toStatus: 'rejected' },
    });
    expect(res.statusCode).toBe(400);
  });
});

describe('POST /api/v1/rescue/:id/invitations', () => {
  it('returns 201 + the invitation, and leaves the one-time token out', async () => {
    const { client, inviteStaffMock } = makeClient();
    const app = await makeApp(client);
    try {
      const inviteRes: InviteStaffResponse = {
        invitation: {
          invitationId: 'inv-1',
          email: 'new@p.example',
          rescueId: 'rsc-1',
          expiration: '2026-06-08T00:00:00Z',
          used: false,
          createdAt: '2026-06-01T00:00:00Z',
          role: RescueV1.StaffRole.STAFF_ROLE_STAFF,
        },
        token: 'a'.repeat(64),
      };
      inviteStaffMock.mockResolvedValueOnce(inviteRes);

      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/rescue/rsc-1/invitations',
        payload: { email: 'new@p.example', title: 'Volunteer' },
      });

      expect(res.statusCode).toBe(201);
      const body = res.json() as { invitation: { invitationId: string; email: string } };
      expect(body.invitation).toMatchObject({ invitationId: 'inv-1', email: 'new@p.example' });
      expect(body).not.toHaveProperty('token');
      expect(res.body).not.toContain('a'.repeat(64));
    } finally {
      await app.close();
    }
  });
});

describe('error mapping fallback', () => {
  it('unknown gRPC code → 500', async () => {
    const { client, getMock } = makeClient();
    const app = await makeApp(client);
    try {
      getMock.mockRejectedValueOnce(new Error('connection refused'));
      const res = await app.inject({ method: 'GET', url: '/api/v1/rescue/rsc-1' });
      expect(res.statusCode).toBe(500);
    } finally {
      await app.close();
    }
  });
});

const QUESTION_FIXTURE: RescueV1.ApplicationQuestion = {
  questionId: 'q-1',
  rescueId: 'rsc-1',
  questionKey: 'e2e_key',
  scope: RescueV1.ApplicationQuestionScope.APPLICATION_QUESTION_SCOPE_RESCUE_SPECIFIC,
  category: 'personal_information',
  questionType: 'text',
  questionText: 'What is your name?',
  options: [],
  displayOrder: 5,
  isEnabled: true,
  isRequired: false,
  stage: 'full',
  createdAt: '2026-06-01T00:00:00Z',
  updatedAt: '2026-06-01T00:00:00Z',
};

describe('application questions routes', () => {
  it('GET lists a rescue questions under the plural prefix', async () => {
    const { client, listQuestionsMock } = makeClient();
    const app = await makeApp(client);
    try {
      listQuestionsMock.mockResolvedValueOnce({ questions: [QUESTION_FIXTURE] });
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/rescues/rsc-1/questions',
        headers: { 'x-user-id': 'staff-1', 'x-user-roles': 'rescue_staff' },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json() as { success: boolean; data: Array<{ questionId: string }> };
      expect(body.success).toBe(true);
      expect(body.data[0].questionId).toBe('q-1');
      const [grpcReq] = listQuestionsMock.mock.calls[0] as [{ rescueId: string }];
      expect(grpcReq.rescueId).toBe('rsc-1');
    } finally {
      await app.close();
    }
  });

  it('GET preserves isEnabled/options/helpText/placeholder/scope through serialization', async () => {
    const { client, listQuestionsMock } = makeClient();
    const app = await makeApp(client);
    try {
      const richQuestion: RescueV1.ApplicationQuestion = {
        ...QUESTION_FIXTURE,
        helpText: 'Give your full legal name',
        placeholder: 'e.g. Alex Jenkinson',
        options: ['dog', 'cat', 'rabbit'],
        isEnabled: true,
      };
      listQuestionsMock.mockResolvedValueOnce({ questions: [richQuestion] });
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/rescues/rsc-1/questions',
        headers: { 'x-user-id': 'staff-1', 'x-user-roles': 'rescue_staff' },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json() as {
        data: Array<{
          isEnabled?: boolean;
          options?: string[];
          helpText?: string;
          placeholder?: string;
          scope?: string;
        }>;
      };
      const q = body.data[0];
      expect(q.isEnabled).toBe(true);
      expect(q.options).toEqual(['dog', 'cat', 'rabbit']);
      expect(q.helpText).toBe('Give your full legal name');
      expect(q.placeholder).toBe('e.g. Alex Jenkinson');
      expect(q.scope).toBe('APPLICATION_QUESTION_SCOPE_RESCUE_SPECIFIC');
    } finally {
      await app.close();
    }
  });

  it('POST maps sortOrder → displayOrder and returns 201 with the question', async () => {
    const { client, createQuestionMock } = makeClient();
    const app = await makeApp(client);
    try {
      createQuestionMock.mockResolvedValueOnce({ question: QUESTION_FIXTURE });
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/rescues/rsc-1/questions',
        headers: { 'x-user-id': 'staff-1', 'x-user-roles': 'rescue_staff' },
        payload: {
          questionKey: 'e2e_key',
          questionText: 'What is your name?',
          category: 'personal_information',
          questionType: 'text',
          isRequired: false,
          sortOrder: 5,
        },
      });
      expect(res.statusCode).toBe(201);
      const body = res.json() as { success: boolean; question: { questionId: string } };
      expect(body.question.questionId).toBe('q-1');
      const [grpcReq] = createQuestionMock.mock.calls[0] as [
        { rescueId: string; displayOrder: number; questionKey: string },
      ];
      expect(grpcReq.rescueId).toBe('rsc-1');
      expect(grpcReq.displayOrder).toBe(5);
      expect(grpcReq.questionKey).toBe('e2e_key');
    } finally {
      await app.close();
    }
  });

  it('POST forwards an explicit stage, and leaves it unset when omitted', async () => {
    const { client, createQuestionMock } = makeClient();
    const app = await makeApp(client);
    try {
      createQuestionMock.mockResolvedValue({ question: QUESTION_FIXTURE });
      await app.inject({
        method: 'POST',
        url: '/api/v1/rescues/rsc-1/questions',
        headers: { 'x-user-id': 'staff-1', 'x-user-roles': 'rescue_staff' },
        payload: {
          questionKey: 'e2e_key',
          questionText: 'What is your name?',
          category: 'personal_information',
          questionType: 'text',
          stage: 'enquiry',
        },
      });
      const [grpcReq] = createQuestionMock.mock.calls[0] as [{ stage?: string }];
      expect(grpcReq.stage).toBe('enquiry');

      await app.inject({
        method: 'POST',
        url: '/api/v1/rescues/rsc-1/questions',
        headers: { 'x-user-id': 'staff-1', 'x-user-roles': 'rescue_staff' },
        payload: {
          questionKey: 'e2e_key_2',
          questionText: 'What is your email?',
          category: 'personal_information',
          questionType: 'email',
        },
      });
      const [secondReq] = createQuestionMock.mock.calls[1] as [{ stage?: string }];
      expect(secondReq.stage).toBeUndefined();
    } finally {
      await app.close();
    }
  });

  it('PUT forwards the questionId + supplied fields and returns 200 with the question', async () => {
    const { client, updateQuestionMock } = makeClient();
    const app = await makeApp(client);
    try {
      updateQuestionMock.mockResolvedValueOnce({
        question: { ...QUESTION_FIXTURE, questionText: 'Updated?' },
      });
      const res = await app.inject({
        method: 'PUT',
        url: '/api/v1/rescues/rsc-1/questions/q-1',
        headers: { 'x-user-id': 'staff-1', 'x-user-roles': 'rescue_staff' },
        payload: { questionText: 'Updated?', isEnabled: false },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json() as { success: boolean; question: { questionText: string } };
      expect(body.success).toBe(true);
      expect(body.question.questionText).toBe('Updated?');
      const [grpcReq] = updateQuestionMock.mock.calls[0] as [
        { questionId: string; questionText?: string; isEnabled?: boolean },
      ];
      expect(grpcReq.questionId).toBe('q-1');
      expect(grpcReq.questionText).toBe('Updated?');
      expect(grpcReq.isEnabled).toBe(false);
    } finally {
      await app.close();
    }
  });

  it('PUT forwards an explicit stage', async () => {
    const { client, updateQuestionMock } = makeClient();
    const app = await makeApp(client);
    try {
      updateQuestionMock.mockResolvedValueOnce({ question: QUESTION_FIXTURE });
      await app.inject({
        method: 'PUT',
        url: '/api/v1/rescues/rsc-1/questions/q-1',
        headers: { 'x-user-id': 'staff-1', 'x-user-roles': 'rescue_staff' },
        payload: { stage: 'enquiry' },
      });
      const [grpcReq] = updateQuestionMock.mock.calls[0] as [{ stage?: string }];
      expect(grpcReq.stage).toBe('enquiry');
    } finally {
      await app.close();
    }
  });

  it('PATCH reorder derives ordered ids from { questions } by displayOrder', async () => {
    const { client, reorderQuestionsMock } = makeClient();
    const app = await makeApp(client);
    try {
      reorderQuestionsMock.mockResolvedValueOnce({
        questions: [
          { ...QUESTION_FIXTURE, questionId: 'q-2', displayOrder: 0 },
          { ...QUESTION_FIXTURE, questionId: 'q-1', displayOrder: 1 },
        ],
      });
      const res = await app.inject({
        method: 'PATCH',
        url: '/api/v1/rescues/rsc-1/questions/reorder',
        headers: { 'x-user-id': 'staff-1', 'x-user-roles': 'rescue_staff' },
        payload: {
          questions: [
            { questionId: 'q-1', displayOrder: 1 },
            { questionId: 'q-2', displayOrder: 0 },
          ],
        },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json() as { success: boolean; data: Array<{ questionId: string }> };
      expect(body.success).toBe(true);
      expect(body.data.map(q => q.questionId)).toEqual(['q-2', 'q-1']);
      const [grpcReq] = reorderQuestionsMock.mock.calls[0] as [
        { rescueId: string; questionIds: string[] },
      ];
      expect(grpcReq.rescueId).toBe('rsc-1');
      // Sorted by displayOrder ascending → q-2 (0) then q-1 (1).
      expect(grpcReq.questionIds).toEqual(['q-2', 'q-1']);
    } finally {
      await app.close();
    }
  });

  it('PATCH reorder accepts a plain questionIds array in order', async () => {
    const { client, reorderQuestionsMock } = makeClient();
    const app = await makeApp(client);
    try {
      reorderQuestionsMock.mockResolvedValueOnce({ questions: [] });
      const res = await app.inject({
        method: 'PATCH',
        url: '/api/v1/rescues/rsc-1/questions/reorder',
        headers: { 'x-user-id': 'staff-1', 'x-user-roles': 'rescue_staff' },
        payload: { questionIds: ['q-3', 'q-1', 'q-2'] },
      });
      expect(res.statusCode).toBe(200);
      const [grpcReq] = reorderQuestionsMock.mock.calls[0] as [
        { rescueId: string; questionIds: string[] },
      ];
      expect(grpcReq.questionIds).toEqual(['q-3', 'q-1', 'q-2']);
    } finally {
      await app.close();
    }
  });

  it('DELETE forwards the questionId and returns the deleted flag', async () => {
    const { client, deleteQuestionMock } = makeClient();
    const app = await makeApp(client);
    try {
      deleteQuestionMock.mockResolvedValueOnce({ deleted: true });
      const res = await app.inject({
        method: 'DELETE',
        url: '/api/v1/rescues/rsc-1/questions/q-1',
        headers: { 'x-user-id': 'staff-1', 'x-user-roles': 'rescue_staff' },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json() as { success: boolean; deleted: boolean };
      expect(body.deleted).toBe(true);
      const [grpcReq] = deleteQuestionMock.mock.calls[0] as [{ questionId: string }];
      expect(grpcReq.questionId).toBe('q-1');
    } finally {
      await app.close();
    }
  });
});
