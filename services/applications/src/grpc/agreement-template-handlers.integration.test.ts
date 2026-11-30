// Real-Postgres coverage for the adoption agreement template handlers: version numbering,
// immutability (the trigger from migration 019) and the enabled-by-default setting.
//
// agreement-template-handlers.test.ts uses a fake pool and cannot prove the SQL runs or that
// the database itself refuses to rewrite history. Skipped (not silently passed) when
// DATABASE_URL is not set; see docs/testing.md.
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { RESCUE_SETTINGS_UPDATE, type RescueId, type UserId } from '@adopt-dont-shop/lib.types';
import { makeNatsDouble, testPrincipal, withTestDatabase } from '@adopt-dont-shop/test-utils';

import type { HandlerDeps } from './adapter.js';
import {
  getAgreementSettings,
  getCurrentAgreementTemplate,
  listAgreementTemplateVersions,
  saveAgreementTemplateVersion,
  updateAgreementSettings,
} from './agreement-template-handlers.js';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

const DB_OPTIONS = {
  schemaPrefix: 'applications',
  migrationsDir: MIGRATIONS_DIR,
  registerTsxLoader: true,
} as const;

const RESCUE_ID = randomUUID();
const OTHER_RESCUE_ID = randomUUID();

// UserId / RescueId are branded strings with no runtime form, so casts are the only way to build them.
const staffOf = (rescueId: string) =>
  testPrincipal({
    userId: randomUUID() as UserId,
    roles: ['rescue_staff'],
    rescueId: rescueId as RescueId,
    permissions: [RESCUE_SETTINGS_UPDATE],
  });

describe.skipIf(!process.env.DATABASE_URL)('agreement templates (real Postgres)', () => {
  it('numbers saves 1 and 2 and leaves version 1 unchanged', async () => {
    await withTestDatabase(DB_OPTIONS, async pool => {
      const deps: HandlerDeps = { pool, nats: makeNatsDouble().connection };
      const staff = staffOf(RESCUE_ID);

      const first = await saveAgreementTemplateVersion(deps, staff, {
        rescueId: RESCUE_ID,
        title: 'Agreement',
        body: 'First wording for {{pet_name}}',
      });
      const second = await saveAgreementTemplateVersion(deps, staff, {
        rescueId: RESCUE_ID,
        title: 'Agreement',
        body: 'Second wording for {{pet_name}}',
      });

      expect(first.version?.versionNumber).toBe(1);
      expect(second.version?.versionNumber).toBe(2);

      const { rows } = await pool.query<{
        version_number: number;
        body: string;
        body_sha256: string;
      }>(
        `SELECT version_number, body, body_sha256
           FROM adoption_agreement_template_versions ORDER BY version_number`
      );
      expect(rows).toHaveLength(2);
      expect(rows[0]).toMatchObject({
        version_number: 1,
        body: 'First wording for {{pet_name}}',
        body_sha256: first.version?.bodySha256,
      });

      const current = await getCurrentAgreementTemplate(deps, staff, { rescueId: RESCUE_ID });
      expect(current.version?.versionNumber).toBe(2);
      const list = await listAgreementTemplateVersions(deps, staff, { rescueId: RESCUE_ID });
      expect(list.versions.map(v => v.versionNumber)).toEqual([2, 1]);
    });
  });

  it('numbers concurrent saves one after the other', async () => {
    await withTestDatabase(DB_OPTIONS, async pool => {
      const deps: HandlerDeps = { pool, nats: makeNatsDouble().connection };
      const staff = staffOf(RESCUE_ID);

      const results = await Promise.all(
        ['a', 'b', 'c', 'd'].map(body =>
          saveAgreementTemplateVersion(deps, staff, { rescueId: RESCUE_ID, title: 'T', body })
        )
      );

      expect(results.map(r => r.version?.versionNumber).sort()).toEqual([1, 2, 3, 4]);
    });
  });

  it('keeps each rescue on its own template', async () => {
    await withTestDatabase(DB_OPTIONS, async pool => {
      const deps: HandlerDeps = { pool, nats: makeNatsDouble().connection };
      await saveAgreementTemplateVersion(deps, staffOf(RESCUE_ID), {
        rescueId: RESCUE_ID,
        title: 'T',
        body: 'mine',
      });

      const other = await getCurrentAgreementTemplate(deps, staffOf(OTHER_RESCUE_ID), {
        rescueId: OTHER_RESCUE_ID,
      });
      expect(other.version).toBeUndefined();
      await expect(
        getCurrentAgreementTemplate(deps, staffOf(OTHER_RESCUE_ID), { rescueId: RESCUE_ID })
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    });
  });

  it('refuses to update or delete a saved version', async () => {
    await withTestDatabase(DB_OPTIONS, async pool => {
      const deps: HandlerDeps = { pool, nats: makeNatsDouble().connection };
      await saveAgreementTemplateVersion(deps, staffOf(RESCUE_ID), {
        rescueId: RESCUE_ID,
        title: 'T',
        body: 'original',
      });

      await expect(
        pool.query(`UPDATE adoption_agreement_template_versions SET body = 'tampered'`)
      ).rejects.toThrow(/append-only/);
      await expect(pool.query(`DELETE FROM adoption_agreement_template_versions`)).rejects.toThrow(
        /append-only/
      );

      const { rows } = await pool.query<{ body: string }>(
        `SELECT body FROM adoption_agreement_template_versions`
      );
      expect(rows).toEqual([{ body: 'original' }]);
    });
  });

  it('rejects a body over the limit at the database too', async () => {
    await withTestDatabase(DB_OPTIONS, async pool => {
      const deps: HandlerDeps = { pool, nats: makeNatsDouble().connection };
      await saveAgreementTemplateVersion(deps, staffOf(RESCUE_ID), {
        rescueId: RESCUE_ID,
        title: 'T',
        body: 'x',
      });
      await expect(
        pool.query(
          `INSERT INTO adoption_agreement_template_versions
             (version_id, template_id, version_number, title, body, body_sha256, created_by)
           SELECT gen_random_uuid(), template_id, 2, 'T', repeat('a', 20001), repeat('0', 64), gen_random_uuid()
             FROM adoption_agreement_templates`
        )
      ).rejects.toThrow(/check/i);
    });
  });

  it('reports disabled for a rescue with no row and persists changes', async () => {
    await withTestDatabase(DB_OPTIONS, async pool => {
      const deps: HandlerDeps = { pool, nats: makeNatsDouble().connection };
      const staff = staffOf(RESCUE_ID);

      const before = await getAgreementSettings(deps, staff, { rescueId: RESCUE_ID });
      expect(before.settings?.enabled).toBe(false);

      await updateAgreementSettings(deps, staff, { rescueId: RESCUE_ID, enabled: true });
      const on = await getAgreementSettings(deps, staff, { rescueId: RESCUE_ID });
      expect(on.settings?.enabled).toBe(true);

      await updateAgreementSettings(deps, staff, { rescueId: RESCUE_ID, enabled: false });
      const off = await getAgreementSettings(deps, staff, { rescueId: RESCUE_ID });
      expect(off.settings?.enabled).toBe(false);

      const { rows } = await pool.query<{ enabled: boolean }>(
        `SELECT enabled FROM rescue_agreement_settings WHERE rescue_id = $1`,
        [OTHER_RESCUE_ID]
      );
      expect(rows).toHaveLength(0);
    });
  });
});
