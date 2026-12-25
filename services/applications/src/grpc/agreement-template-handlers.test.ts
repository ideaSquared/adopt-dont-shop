// Behaviour of the adoption agreement template handlers against a fake pool: who may call
// them, what text is accepted, and what the audit trail carries. The SQL and the immutability
// trigger run against real Postgres in agreement-template-handlers.integration.test.ts.
import { randomUUID } from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import type { Principal } from '@adopt-dont-shop/authz';
import {
  APPLICATIONS_VIEW,
  RESCUE_SETTINGS_UPDATE,
  type Permission,
  type RescueId,
  type UserId,
} from '@adopt-dont-shop/lib.types';
import { makeNatsDouble, testPrincipal } from '@adopt-dont-shop/test-utils';

import { AGREEMENT_BODY_MAX_CHARS } from '../domain/agreement-template-format.js';

import type { HandlerDeps } from './adapter.js';
import {
  getAgreementSettings,
  getCurrentAgreementTemplate,
  listAgreementTemplateVersions,
  saveAgreementTemplateVersion,
  updateAgreementSettings,
} from './agreement-template-handlers.js';

const RESCUE_ID = randomUUID();
const OTHER_RESCUE_ID = randomUUID();
const USER_ID = randomUUID();

// UserId / RescueId are branded strings with no runtime form, so casts are the only way to build them.
const staff = (rescueId: string, permissions: Permission[] = [RESCUE_SETTINGS_UPDATE]): Principal =>
  testPrincipal({
    userId: USER_ID as UserId,
    roles: ['rescue_staff'],
    rescueId: rescueId as RescueId,
    permissions,
  });

type FakeOptions = {
  settingsRow?: { enabled: boolean };
  failOn?: string;
};

// `query` serves both pool and transaction-client calls, which is how withTransaction sees it.
function setup(options: FakeOptions = {}) {
  const statements: { sql: string; params: unknown[] }[] = [];
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    statements.push({ sql, params });
    if (options.failOn !== undefined && sql.includes(options.failOn)) {
      throw new Error('boom');
    }
    if (sql.includes('INSERT INTO adoption_agreement_templates')) {
      return { rows: [{ template_id: randomUUID() }] };
    }
    if (sql.includes('INSERT INTO adoption_agreement_template_versions')) {
      return {
        rows: [
          {
            version_id: params[1],
            rescue_id: params[6],
            version_number: 1,
            title: params[2],
            body: params[3],
            body_sha256: params[4],
            created_by: params[5],
            created_at: new Date('2026-06-01T00:00:00.000Z'),
          },
        ],
      };
    }
    if (sql.includes('FROM rescue_agreement_settings')) {
      return { rows: options.settingsRow === undefined ? [] : [options.settingsRow] };
    }
    return { rows: [] };
  });
  const client = { query, release: vi.fn() };
  const pool = { query, connect: async () => client } as unknown as HandlerDeps['pool'];
  const nats = makeNatsDouble();
  const deps: HandlerDeps = { pool, nats: nats.connection };
  return { deps, nats, statements };
}

function publishedAuditEvents(nats: ReturnType<typeof makeNatsDouble>) {
  const decoder = new TextDecoder();
  return nats.publishSpy.mock.calls
    .filter(([subject]) => subject === 'applications.actionTaken')
    .map(
      ([, data]) =>
        JSON.parse(decoder.decode(data as Uint8Array)) as {
          payload: { action: string; aggregateId: string; payload: Record<string, unknown> };
        }
    );
}

const save = (deps: HandlerDeps, principal: Principal, overrides = {}) =>
  saveAgreementTemplateVersion(deps, principal, {
    rescueId: RESCUE_ID,
    title: 'Adoption agreement',
    body: '# Agreement\n\nI, {{adopter_name}}, will care for {{pet_name}}.',
    ...overrides,
  });

describe('access control', () => {
  const calls = {
    save: (deps: HandlerDeps, p: Principal) => save(deps, p),
    getCurrent: (deps: HandlerDeps, p: Principal) =>
      getCurrentAgreementTemplate(deps, p, { rescueId: RESCUE_ID }),
    list: (deps: HandlerDeps, p: Principal) =>
      listAgreementTemplateVersions(deps, p, { rescueId: RESCUE_ID }),
    getSettings: (deps: HandlerDeps, p: Principal) =>
      getAgreementSettings(deps, p, { rescueId: RESCUE_ID }),
    updateSettings: (deps: HandlerDeps, p: Principal) =>
      updateAgreementSettings(deps, p, { rescueId: RESCUE_ID, enabled: true }),
  };

  it.each(Object.entries(calls))(
    '%s denies staff without the rescue settings permission',
    async (_name, call) => {
      const { deps, statements } = setup();
      await expect(call(deps, staff(RESCUE_ID, [APPLICATIONS_VIEW]))).rejects.toMatchObject({
        code: 'PERMISSION_DENIED',
      });
      expect(statements).toHaveLength(0);
    }
  );

  it.each(Object.entries(calls))(
    '%s denies staff of another rescue even with the permission',
    async (_name, call) => {
      const { deps, statements } = setup();
      await expect(call(deps, staff(OTHER_RESCUE_ID))).rejects.toMatchObject({
        code: 'PERMISSION_DENIED',
      });
      expect(statements).toHaveLength(0);
    }
  );

  it.each(Object.entries(calls))('%s allows staff of the rescue', async (_name, call) => {
    const { deps } = setup();
    await expect(call(deps, staff(RESCUE_ID))).resolves.toBeDefined();
  });

  it('rejects a rescue id that is not a UUID before touching the database', async () => {
    const { deps, statements } = setup();
    await expect(
      getAgreementSettings(deps, staff(RESCUE_ID), { rescueId: 'not-a-uuid' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect(statements).toHaveLength(0);
  });
});

describe('saveAgreementTemplateVersion validation', () => {
  it.each([
    ['an empty body', { body: '' }],
    ['a whitespace-only body', { body: ' \n\n ' }],
    ['an empty title', { title: '  ' }],
    ['a body over the limit', { body: 'a'.repeat(AGREEMENT_BODY_MAX_CHARS + 1) }],
    ['a title over the limit', { title: 'a'.repeat(201) }],
    ['an unknown merge field', { body: 'Hello {{adopter_email}}' }],
    ['a merge field with spaces', { body: 'Hello {{ pet_name }}' }],
    ['an unterminated merge field', { body: 'Hello {{pet_name' }],
    ['an unknown merge field in the title', { title: '{{secret}}' }],
    ['a control character', { body: 'Hello\u0000world' }],
    ['an emoji in the body', { body: 'I will love {{pet_name}} 🐶' }],
    ['an emoji in the title', { title: 'Adoption agreement ❤️' }],
    ['a script the PDF font lacks', { body: '欢迎' }],
  ])('rejects %s', async (_label, overrides) => {
    const { deps, statements, nats } = setup();
    await expect(save(deps, staff(RESCUE_ID), overrides)).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
    expect(statements).toHaveLength(0);
    expect(publishedAuditEvents(nats)).toHaveLength(0);
  });

  it('accepts a body of exactly the maximum length', async () => {
    const { deps } = setup();
    await expect(
      save(deps, staff(RESCUE_ID), { body: 'a'.repeat(AGREEMENT_BODY_MAX_CHARS) })
    ).resolves.toBeDefined();
  });

  it('accepts all three merge fields and stores markup characters as plain text', async () => {
    const { deps } = setup();
    const body = '{{adopter_name}} {{pet_name}} {{rescue_name}} <b>bold</b> & more';
    const { version } = await save(deps, staff(RESCUE_ID), { body });
    expect(version?.body).toBe(body);
  });

  it('normalises line endings and hashes the stored text', async () => {
    const { deps } = setup();
    const { version } = await save(deps, staff(RESCUE_ID), { body: 'one\r\n\r\ntwo' });
    expect(version?.body).toBe('one\n\ntwo');
    expect(version?.bodySha256).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('audit trail', () => {
  it('publishes templatePublished with ids and version number but no template text', async () => {
    const { deps, nats } = setup();
    const { version } = await save(deps, staff(RESCUE_ID), {
      title: 'Very Distinctive Title',
      body: 'Very distinctive body text',
    });

    const events = publishedAuditEvents(nats);
    expect(events).toHaveLength(1);
    expect(events[0].payload).toMatchObject({
      action: 'templatePublished',
      aggregateId: RESCUE_ID,
      payload: { rescueId: RESCUE_ID, versionId: version?.versionId, versionNumber: 1 },
    });
    const serialised = JSON.stringify(events[0]);
    expect(serialised).not.toContain('Very Distinctive');
    expect(serialised).not.toContain('distinctive body');
  });

  it('publishes nothing when the save rolls back', async () => {
    const { deps, nats } = setup({ failOn: 'INSERT INTO adoption_agreement_template_versions' });
    await expect(save(deps, staff(RESCUE_ID))).rejects.toThrow();
    expect(publishedAuditEvents(nats)).toHaveLength(0);
  });

  it('publishes settingChanged with the new value when the flag changes', async () => {
    const { deps, nats } = setup();
    await updateAgreementSettings(deps, staff(RESCUE_ID), { rescueId: RESCUE_ID, enabled: true });

    const events = publishedAuditEvents(nats);
    expect(events).toHaveLength(1);
    expect(events[0].payload).toMatchObject({
      action: 'settingChanged',
      aggregateId: RESCUE_ID,
      payload: { rescueId: RESCUE_ID, enabled: true },
    });
  });

  it('writes and publishes nothing when the flag already has that value', async () => {
    const { deps, nats, statements } = setup({ settingsRow: { enabled: true } });
    const res = await updateAgreementSettings(deps, staff(RESCUE_ID), {
      rescueId: RESCUE_ID,
      enabled: true,
    });

    expect(res.settings?.enabled).toBe(true);
    expect(publishedAuditEvents(nats)).toHaveLength(0);
    expect(statements.some(s => s.sql.includes('INSERT INTO rescue_agreement_settings'))).toBe(
      false
    );
  });

  it('publishes nothing when the settings write rolls back', async () => {
    const { deps, nats } = setup({ failOn: 'INSERT INTO rescue_agreement_settings' });
    await expect(
      updateAgreementSettings(deps, staff(RESCUE_ID), { rescueId: RESCUE_ID, enabled: true })
    ).rejects.toThrow();
    expect(publishedAuditEvents(nats)).toHaveLength(0);
  });
});

describe('settings defaults', () => {
  it('reads as disabled for a rescue with no settings row', async () => {
    const { deps } = setup();
    const res = await getAgreementSettings(deps, staff(RESCUE_ID), { rescueId: RESCUE_ID });
    expect(res.settings).toEqual({ rescueId: RESCUE_ID, enabled: false });
  });

  it('turning the feature off for a rescue that never had it on is a no-op', async () => {
    const { deps, nats } = setup();
    const res = await updateAgreementSettings(deps, staff(RESCUE_ID), {
      rescueId: RESCUE_ID,
      enabled: false,
    });
    expect(res.settings?.enabled).toBe(false);
    expect(publishedAuditEvents(nats)).toHaveLength(0);
  });
});

describe('getCurrentAgreementTemplate', () => {
  it('returns no version for a rescue that has not published a template', async () => {
    const { deps } = setup();
    const res = await getCurrentAgreementTemplate(deps, staff(RESCUE_ID), { rescueId: RESCUE_ID });
    expect(res.version).toBeUndefined();
  });
});
