// gRPC handlers: adoption agreement templates and the per-rescue enable setting
// (issue #1951, step 1 of #1758).
//
// One template per rescue; every save inserts a new immutable version
// (migration 018). Nothing here updates or deletes a version. The setting is off
// by default: a rescue with no row reads as disabled.
//
// All five RPCs are rescue-scoped and require RESCUE_SETTINGS_UPDATE for the
// target rescue, checked here in the handler (the gateway gate is not enough).
// A principal from another rescue is denied for reads too: the template is not
// public, and adopter-facing reads belong to a later step.

import { createHash, randomUUID } from 'node:crypto';

import { requirePermission, type Principal } from '@adopt-dont-shop/authz';
import { withTransaction } from '@adopt-dont-shop/events';
import { RESCUE_SETTINGS_UPDATE, type RescueId } from '@adopt-dont-shop/lib.types';
import type {
  AgreementSettings,
  AgreementTemplateVersion,
  AgreementTemplateVersionSummary,
  GetAgreementSettingsRequest,
  GetAgreementSettingsResponse,
  GetCurrentAgreementTemplateRequest,
  GetCurrentAgreementTemplateResponse,
  ListAgreementTemplateVersionsRequest,
  ListAgreementTemplateVersionsResponse,
  SaveAgreementTemplateVersionRequest,
  SaveAgreementTemplateVersionResponse,
  UpdateAgreementSettingsRequest,
  UpdateAgreementSettingsResponse,
} from '@adopt-dont-shop/proto';

import { validateAgreementTemplate } from '../domain/agreement-template-format.js';

import { HandlerError, type HandlerDeps } from './adapter.js';
import { agreementSettingChanged, agreementTemplatePublished } from './audit.js';

type VersionRow = {
  version_id: string;
  rescue_id: string;
  version_number: number;
  title: string;
  body: string;
  body_sha256: string;
  created_by: string;
  created_at: Date;
};

type SummaryRow = Omit<VersionRow, 'rescue_id' | 'body'>;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const toVersion = (row: VersionRow): AgreementTemplateVersion => ({
  versionId: row.version_id,
  rescueId: row.rescue_id,
  versionNumber: row.version_number,
  title: row.title,
  body: row.body,
  bodySha256: row.body_sha256,
  createdBy: row.created_by,
  createdAt: row.created_at.toISOString(),
});

const toSummary = (row: SummaryRow): AgreementTemplateVersionSummary => ({
  versionId: row.version_id,
  versionNumber: row.version_number,
  title: row.title,
  bodySha256: row.body_sha256,
  createdBy: row.created_by,
  createdAt: row.created_at.toISOString(),
});

const settings = (rescueId: string, enabled: boolean): AgreementSettings => ({
  rescueId,
  enabled,
});

function requireRescueSettingsAccess(principal: Principal, rescueId: string): void {
  if (!UUID_PATTERN.test(rescueId)) {
    throw new HandlerError('INVALID_ARGUMENT', 'rescue_id must be a UUID');
  }
  if (!requirePermission(principal, RESCUE_SETTINGS_UPDATE, { rescueId: rescueId as RescueId })) {
    throw new HandlerError(
      'PERMISSION_DENIED',
      `'${RESCUE_SETTINGS_UPDATE}' required for this rescue`
    );
  }
}

// --- SaveAgreementTemplateVersion ----------------------------------------

export async function saveAgreementTemplateVersion(
  deps: HandlerDeps,
  principal: Principal,
  req: SaveAgreementTemplateVersionRequest
): Promise<SaveAgreementTemplateVersionResponse> {
  requireRescueSettingsAccess(principal, req.rescueId);

  const validation = validateAgreementTemplate({ title: req.title, body: req.body });
  if (!validation.ok) {
    throw new HandlerError('INVALID_ARGUMENT', validation.reason);
  }
  const { title, body } = validation;
  const bodySha256 = createHash('sha256').update(body, 'utf8').digest('hex');

  const version = await withTransaction(deps, async ({ client, publish }) => {
    // The no-op update takes a row lock on the rescue's template, so two concurrent saves
    // are numbered one after the other instead of both computing the same next number.
    const { rows: templateRows } = await client.query<{ template_id: string }>(
      `INSERT INTO adoption_agreement_templates (template_id, rescue_id)
       VALUES ($1, $2)
       ON CONFLICT (rescue_id) DO UPDATE SET rescue_id = EXCLUDED.rescue_id
       RETURNING template_id`,
      [randomUUID(), req.rescueId]
    );
    const templateId = templateRows[0].template_id;

    const { rows } = await client.query<VersionRow>(
      `INSERT INTO adoption_agreement_template_versions
         (version_id, template_id, version_number, title, body, body_sha256, created_by)
       SELECT $2::uuid, $1::uuid, COALESCE(MAX(version_number), 0) + 1, $3::text, $4::text,
              $5::char(64), $6::uuid
         FROM adoption_agreement_template_versions
        WHERE template_id = $1::uuid
       RETURNING version_id, $7::uuid AS rescue_id, version_number, title, body, body_sha256,
                 created_by, created_at`,
      [templateId, randomUUID(), title, body, bodySha256, principal.userId, req.rescueId]
    );
    const row = rows[0];

    publish(
      agreementTemplatePublished({
        rescueId: req.rescueId,
        versionId: row.version_id,
        versionNumber: row.version_number,
        actorUserId: principal.userId,
      })
    );
    return toVersion(row);
  });

  return { version };
}

// --- GetCurrentAgreementTemplate -----------------------------------------

export async function getCurrentAgreementTemplate(
  deps: HandlerDeps,
  principal: Principal,
  req: GetCurrentAgreementTemplateRequest
): Promise<GetCurrentAgreementTemplateResponse> {
  requireRescueSettingsAccess(principal, req.rescueId);

  const { rows } = await deps.pool.query<VersionRow>(
    `SELECT v.version_id, t.rescue_id, v.version_number, v.title, v.body, v.body_sha256,
            v.created_by, v.created_at
       FROM adoption_agreement_templates t
       JOIN adoption_agreement_template_versions v ON v.template_id = t.template_id
      WHERE t.rescue_id = $1
      ORDER BY v.version_number DESC
      LIMIT 1`,
    [req.rescueId]
  );

  return { version: rows[0] === undefined ? undefined : toVersion(rows[0]) };
}

// --- ListAgreementTemplateVersions ---------------------------------------

export async function listAgreementTemplateVersions(
  deps: HandlerDeps,
  principal: Principal,
  req: ListAgreementTemplateVersionsRequest
): Promise<ListAgreementTemplateVersionsResponse> {
  requireRescueSettingsAccess(principal, req.rescueId);

  const { rows } = await deps.pool.query<SummaryRow>(
    `SELECT v.version_id, v.version_number, v.title, v.body_sha256, v.created_by, v.created_at
       FROM adoption_agreement_templates t
       JOIN adoption_agreement_template_versions v ON v.template_id = t.template_id
      WHERE t.rescue_id = $1
      ORDER BY v.version_number DESC`,
    [req.rescueId]
  );

  return { versions: rows.map(toSummary) };
}

// --- GetAgreementSettings ------------------------------------------------

async function readEnabled(deps: Pick<HandlerDeps, 'pool'>, rescueId: string): Promise<boolean> {
  const { rows } = await deps.pool.query<{ enabled: boolean }>(
    `SELECT enabled FROM rescue_agreement_settings WHERE rescue_id = $1`,
    [rescueId]
  );
  // No row means the rescue never turned the feature on.
  return rows[0]?.enabled ?? false;
}

export async function getAgreementSettings(
  deps: HandlerDeps,
  principal: Principal,
  req: GetAgreementSettingsRequest
): Promise<GetAgreementSettingsResponse> {
  requireRescueSettingsAccess(principal, req.rescueId);

  return { settings: settings(req.rescueId, await readEnabled(deps, req.rescueId)) };
}

// --- UpdateAgreementSettings ---------------------------------------------

export async function updateAgreementSettings(
  deps: HandlerDeps,
  principal: Principal,
  req: UpdateAgreementSettingsRequest
): Promise<UpdateAgreementSettingsResponse> {
  requireRescueSettingsAccess(principal, req.rescueId);

  await withTransaction(deps, async ({ client, publish }) => {
    const { rows } = await client.query<{ enabled: boolean }>(
      `SELECT enabled FROM rescue_agreement_settings WHERE rescue_id = $1 FOR UPDATE`,
      [req.rescueId]
    );
    // Setting the value it already has is not a change: no write, no audit event.
    if ((rows[0]?.enabled ?? false) === req.enabled) {
      return;
    }

    await client.query(
      `INSERT INTO rescue_agreement_settings (rescue_id, enabled, updated_by, updated_at)
       VALUES ($1, $2, $3, now())
       ON CONFLICT (rescue_id)
       DO UPDATE SET enabled = EXCLUDED.enabled, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [req.rescueId, req.enabled, principal.userId]
    );
    publish(
      agreementSettingChanged({
        rescueId: req.rescueId,
        changeId: randomUUID(),
        enabled: req.enabled,
        actorUserId: principal.userId,
      })
    );
  });

  return { settings: settings(req.rescueId, req.enabled) };
}
