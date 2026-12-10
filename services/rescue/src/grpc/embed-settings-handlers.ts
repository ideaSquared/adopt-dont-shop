// gRPC handlers for a rescue's website-embed settings, stored on the typed
// rescue.rescue_settings 1:1 row (migration 017). Embedding is opt-in: a rescue
// with no settings row, and every row created before the migration, reads as
// embed_enabled = false with no theme.
//
// Discipline:
//   - Permission gating is rescue-scoped `rescues.read` / `rescues.update`
//     (RESCUE_SETTINGS_VIEW / RESCUE_SETTINGS_UPDATE), checked here and not
//     only at the gateway.
//   - Only a VERIFIED rescue may turn embedding on; turning it off is always
//     allowed.
//   - The write and its `rescue.actionTaken` audit event share one
//     withTransaction, so the event fires only on commit.

import { requirePermission, type Principal } from '@adopt-dont-shop/authz';
import { withTransaction } from '@adopt-dont-shop/events';
import {
  RESCUE_SETTINGS_UPDATE,
  RESCUE_SETTINGS_VIEW,
  type RescueId,
} from '@adopt-dont-shop/lib.types';
import type {
  EmbedSettings,
  GetEmbedSettingsRequest,
  GetEmbedSettingsResponse,
  GetPublicEmbedConfigRequest,
  GetPublicEmbedConfigResponse,
  UpdateEmbedSettingsRequest,
  UpdateEmbedSettingsResponse,
} from '@adopt-dont-shop/proto';

import { rescueActionTaken } from './audit.js';
import { findInvalidThemeColour, type EmbedThemeValue } from './embed-theme.js';
import { HandlerError, type HandlerDeps } from './handlers.js';

type EmbedSettingsRow = {
  embed_enabled: boolean;
  embed_theme: EmbedThemeValue | null;
  version: number;
};

const toProto = (row: Pick<EmbedSettingsRow, 'embed_enabled' | 'embed_theme'>): EmbedSettings => ({
  embedEnabled: row.embed_enabled,
  embedTheme: row.embed_theme ?? undefined,
});

// A rescue that has never saved embed settings has no row; it reads as the
// defaults rather than as an error.
const DEFAULT_SETTINGS = { embed_enabled: false, embed_theme: null } as const;

export async function getEmbedSettings(
  deps: HandlerDeps,
  principal: Principal,
  req: GetEmbedSettingsRequest
): Promise<GetEmbedSettingsResponse> {
  if (!req.rescueId) {
    throw new HandlerError('INVALID_ARGUMENT', 'rescue_id is required');
  }
  if (!requirePermission(principal, RESCUE_SETTINGS_VIEW, { rescueId: req.rescueId as RescueId })) {
    throw new HandlerError(
      'PERMISSION_DENIED',
      `'${RESCUE_SETTINGS_VIEW}' required for this rescue`
    );
  }

  const rescue = await deps.pool.query<{ rescue_id: string }>(
    `SELECT rescue_id FROM rescue.rescues WHERE rescue_id = $1 AND deleted_at IS NULL`,
    [req.rescueId]
  );
  if (!rescue.rows[0]) {
    throw new HandlerError('NOT_FOUND', `rescue ${req.rescueId} not found`);
  }

  const { rows } = await deps.pool.query<EmbedSettingsRow>(
    `SELECT embed_enabled, embed_theme, version FROM rescue.rescue_settings WHERE rescue_id = $1`,
    [req.rescueId]
  );
  return { settings: toProto(rows[0] ?? DEFAULT_SETTINGS) };
}

export async function updateEmbedSettings(
  deps: HandlerDeps,
  principal: Principal,
  req: UpdateEmbedSettingsRequest
): Promise<UpdateEmbedSettingsResponse> {
  if (!req.rescueId) {
    throw new HandlerError('INVALID_ARGUMENT', 'rescue_id is required');
  }
  if (
    !requirePermission(principal, RESCUE_SETTINGS_UPDATE, { rescueId: req.rescueId as RescueId })
  ) {
    throw new HandlerError(
      'PERMISSION_DENIED',
      `'${RESCUE_SETTINGS_UPDATE}' required for this rescue`
    );
  }
  if (req.embedEnabled === undefined && req.embedTheme === undefined) {
    throw new HandlerError('INVALID_ARGUMENT', 'embed_enabled or embed_theme is required');
  }
  const invalidColour = req.embedTheme ? findInvalidThemeColour(req.embedTheme) : undefined;
  if (req.embedTheme && invalidColour) {
    throw new HandlerError(
      'INVALID_ARGUMENT',
      `embed_theme.${invalidColour} must be a 6-digit hex colour like #1A2B3C`
    );
  }
  const theme: EmbedThemeValue | undefined = req.embedTheme && {
    primary: req.embedTheme.primary,
    background: req.embedTheme.background,
    text: req.embedTheme.text,
  };

  let saved: EmbedSettingsRow | undefined;
  await withTransaction(deps, async ({ client, publish }) => {
    // FOR SHARE: the verified check below must hold until this commits, so a
    // concurrent suspension cannot slip between the check and the write.
    const rescue = await client.query<{ status: string }>(
      `SELECT status FROM rescue.rescues
       WHERE rescue_id = $1 AND deleted_at IS NULL FOR SHARE`,
      [req.rescueId]
    );
    if (!rescue.rows[0]) {
      throw new HandlerError('NOT_FOUND', `rescue ${req.rescueId} not found`);
    }
    if (req.embedEnabled === true && rescue.rows[0].status !== 'verified') {
      throw new HandlerError(
        'FAILED_PRECONDITION',
        'embedding can only be enabled for a verified rescue'
      );
    }

    const existing = await client.query<EmbedSettingsRow>(
      `SELECT embed_enabled, embed_theme, version FROM rescue.rescue_settings
       WHERE rescue_id = $1 FOR UPDATE`,
      [req.rescueId]
    );
    const before = existing.rows[0] ?? DEFAULT_SETTINGS;

    const result = await client.query<EmbedSettingsRow>(
      `INSERT INTO rescue.rescue_settings
         (rescue_id, embed_enabled, embed_theme, created_by, updated_by)
       VALUES ($1, COALESCE($2::boolean, false), $3::jsonb, $4, $4)
       ON CONFLICT (rescue_id) DO UPDATE SET
         embed_enabled = COALESCE($2::boolean, rescue_settings.embed_enabled),
         embed_theme = COALESCE($3::jsonb, rescue_settings.embed_theme),
         updated_by = $4,
         updated_at = now(),
         version = rescue_settings.version + 1
       RETURNING embed_enabled, embed_theme, version`,
      [
        req.rescueId,
        req.embedEnabled ?? null,
        theme ? JSON.stringify(theme) : null,
        principal.userId,
      ]
    );
    saved = result.rows[0];
    if (!saved) {
      throw new HandlerError('INTERNAL', 'embed settings upsert returned no rows');
    }

    publish(
      rescueActionTaken(`embed.${saved.version}`, {
        aggregateType: 'rescue',
        aggregateId: req.rescueId,
        action: 'update',
        actorUserId: principal.userId,
        details: {
          setting: 'embed',
          before: toProto(before),
          after: toProto(saved),
        },
      })
    );
  });

  if (!saved) {
    throw new HandlerError('INTERNAL', 'embed settings update returned no rows');
  }
  return { settings: toProto(saved) };
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Public and anonymous (the widget feed). One query that yields a row only for
// a live, verified rescue with embedding on, so every other case (unknown,
// malformed id, deleted, unverified, embedding off) takes the same NOT_FOUND
// path and the caller cannot tell them apart. Only the theme leaves here.
export async function getPublicEmbedConfig(
  deps: HandlerDeps,
  _principal: Principal | null,
  req: GetPublicEmbedConfigRequest
): Promise<GetPublicEmbedConfigResponse> {
  const notFound = new HandlerError('NOT_FOUND', 'not found');
  if (!UUID_PATTERN.test(req.rescueId)) {
    throw notFound;
  }
  const { rows } = await deps.pool.query<Pick<EmbedSettingsRow, 'embed_theme'>>(
    `SELECT s.embed_theme
       FROM rescue.rescues r
       JOIN rescue.rescue_settings s ON s.rescue_id = r.rescue_id
      WHERE r.rescue_id = $1::uuid
        AND r.deleted_at IS NULL
        AND r.status = 'verified'
        AND s.embed_enabled`,
    [req.rescueId]
  );
  if (!rows[0]) {
    throw notFound;
  }
  return { embedTheme: rows[0].embed_theme ?? undefined };
}
