// gRPC handlers for the rescue service's application-questions surface —
// the rescue-configurable adoption questionnaire. Ports the monolith's
// /api/v1/rescues/:rescueId/questions CRUD onto the rescue.application_
// questions table (migration 006).
//
// Discipline matches handlers.ts / staff-foster-handlers.ts:
//   - Permission gating via @adopt-dont-shop/authz, rescue-scoped so a
//     staffer only manages their own rescue's questions. Writes need
//     rescues.update (rescue settings, held by rescue admins), not
//     applications.update, which every staff member needs to process
//     applications (#2451).
//   - `core` rows (rescue_id IS NULL) are the shared baseline: visible to
//     every rescue's list, but immutable here (only rescue_specific rows
//     can be created/deleted).
//   - Soft-delete (deleted_at) — never a hard DELETE.

import { randomUUID } from 'node:crypto';

import { requirePermission, type Principal } from '@adopt-dont-shop/authz';
import { withTransaction } from '@adopt-dont-shop/events';
import {
  APPLICATIONS_CREATE,
  APPLICATIONS_VIEW as APPLICATIONS_READ,
  RESCUE_SETTINGS_UPDATE,
  type RescueId,
} from '@adopt-dont-shop/lib.types';
import {
  RescueV1,
  type ApplicationQuestion,
  type CreateApplicationQuestionRequest,
  type CreateApplicationQuestionResponse,
  type DeleteApplicationQuestionRequest,
  type DeleteApplicationQuestionResponse,
  type ListApplicationQuestionsRequest,
  type ListApplicationQuestionsResponse,
  type ReorderApplicationQuestionsRequest,
  type ReorderApplicationQuestionsResponse,
  type UpdateApplicationQuestionRequest,
  type UpdateApplicationQuestionResponse,
} from '@adopt-dont-shop/proto';

import { HandlerError, type HandlerDeps } from './handlers.js';

// --- Row shape -------------------------------------------------------

type ApplicationQuestionRow = {
  question_id: string;
  rescue_id: string | null;
  question_key: string;
  scope: 'core' | 'rescue_specific';
  category: string;
  question_type: string;
  question_text: string;
  help_text: string | null;
  placeholder: string | null;
  options: string[] | null;
  display_order: number;
  is_enabled: boolean;
  is_required: boolean;
  stage: 'enquiry' | 'full';
  created_at: Date;
  updated_at: Date;
};

const QUESTION_SELECT = `
  question_id, rescue_id, question_key, scope, category, question_type,
  question_text, help_text, placeholder, options, display_order,
  is_enabled, is_required, stage, created_at, updated_at
`;

const scopeToProto = (s: 'core' | 'rescue_specific'): RescueV1.ApplicationQuestionScope =>
  s === 'core'
    ? RescueV1.ApplicationQuestionScope.APPLICATION_QUESTION_SCOPE_CORE
    : RescueV1.ApplicationQuestionScope.APPLICATION_QUESTION_SCOPE_RESCUE_SPECIFIC;

const questionRowToProto = (row: ApplicationQuestionRow): ApplicationQuestion => ({
  questionId: row.question_id,
  rescueId: row.rescue_id ?? undefined,
  questionKey: row.question_key,
  scope: scopeToProto(row.scope),
  category: row.category,
  questionType: row.question_type,
  questionText: row.question_text,
  helpText: row.help_text ?? undefined,
  placeholder: row.placeholder ?? undefined,
  options: row.options ?? [],
  displayOrder: row.display_order,
  isEnabled: row.is_enabled,
  isRequired: row.is_required,
  stage: row.stage,
  createdAt: row.created_at.toISOString(),
  updatedAt: row.updated_at.toISOString(),
});

// --- ListApplicationQuestions ----------------------------------------

export async function listApplicationQuestions(
  deps: HandlerDeps,
  principal: Principal,
  req: ListApplicationQuestionsRequest
): Promise<ListApplicationQuestionsResponse> {
  if (!req.rescueId) {
    throw new HandlerError('INVALID_ARGUMENT', 'rescue_id is required');
  }
  // Staff read their own rescue's questionnaire; an applicant reads it to fill
  // in the application form for one of that rescue's pets.
  const canRead =
    requirePermission(principal, APPLICATIONS_READ, { rescueId: req.rescueId as RescueId }) ||
    requirePermission(principal, APPLICATIONS_CREATE);
  if (!canRead) {
    throw new HandlerError(
      'PERMISSION_DENIED',
      `'${APPLICATIONS_READ}' for this rescue or '${APPLICATIONS_CREATE}' required`
    );
  }

  // The shared `core` baseline (rescue_id IS NULL) plus this rescue's own
  // questions, in display order. Soft-deleted rows are excluded.
  const res = await deps.pool.query<ApplicationQuestionRow>(
    `SELECT ${QUESTION_SELECT}
       FROM rescue.application_questions
      WHERE deleted_at IS NULL
        AND (rescue_id IS NULL OR rescue_id = $1)
      ORDER BY display_order ASC, created_at ASC`,
    [req.rescueId]
  );
  return { questions: res.rows.map(questionRowToProto) };
}

// --- CreateApplicationQuestion ---------------------------------------

export async function createApplicationQuestion(
  deps: HandlerDeps,
  principal: Principal,
  req: CreateApplicationQuestionRequest
): Promise<CreateApplicationQuestionResponse> {
  if (!req.rescueId) {
    throw new HandlerError('INVALID_ARGUMENT', 'rescue_id is required');
  }
  if (!req.questionKey) {
    throw new HandlerError('INVALID_ARGUMENT', 'question_key is required');
  }
  if (!req.questionText) {
    throw new HandlerError('INVALID_ARGUMENT', 'question_text is required');
  }
  if (!req.category) {
    throw new HandlerError('INVALID_ARGUMENT', 'category is required');
  }
  if (!req.questionType) {
    throw new HandlerError('INVALID_ARGUMENT', 'question_type is required');
  }
  if (
    !requirePermission(principal, RESCUE_SETTINGS_UPDATE, { rescueId: req.rescueId as RescueId })
  ) {
    throw new HandlerError(
      'PERMISSION_DENIED',
      `'${RESCUE_SETTINGS_UPDATE}' required for this rescue`
    );
  }

  const questionId = randomUUID();
  // options is text[]; pass null when empty so the column stays NULL.
  const options = req.options.length > 0 ? req.options : null;
  // Unset stage defaults to 'full' — single-stage behaviour.
  const stage = req.stage ?? 'full';
  let inserted: ApplicationQuestionRow | undefined;
  try {
    const res = await deps.pool.query<ApplicationQuestionRow>(
      `
      INSERT INTO rescue.application_questions (
        question_id, rescue_id, question_key, scope, category, question_type,
        question_text, help_text, placeholder, options, display_order,
        is_required, stage, created_by, created_at, updated_at
      )
      VALUES ($1, $2, $3, 'rescue_specific', $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, now(), now())
      RETURNING ${QUESTION_SELECT}
      `,
      [
        questionId,
        req.rescueId,
        req.questionKey,
        req.category,
        req.questionType,
        req.questionText,
        req.helpText ?? null,
        req.placeholder ?? null,
        options,
        req.displayOrder,
        req.isRequired,
        stage,
        principal.userId,
      ]
    );
    inserted = res.rows[0];
  } catch (err) {
    // The (question_key, rescue_id) partial-unique index rejects a
    // duplicate key for the same rescue.
    if ((err as { code?: string }).code === '23505') {
      throw new HandlerError(
        'INVALID_ARGUMENT',
        `question_key '${req.questionKey}' already exists for this rescue`
      );
    }
    // A bad category/question_type value fails the ENUM cast (22P02); a bad
    // stage value violates its CHECK constraint (23514).
    const code = (err as { code?: string }).code;
    if (code === '22P02' || code === '23514') {
      throw new HandlerError('INVALID_ARGUMENT', 'invalid category, question_type, or stage');
    }
    throw err;
  }

  if (!inserted) {
    throw new HandlerError('INTERNAL', 'application question insert returned no rows');
  }
  return { question: questionRowToProto(inserted) };
}

// --- DeleteApplicationQuestion ---------------------------------------

export async function deleteApplicationQuestion(
  deps: HandlerDeps,
  principal: Principal,
  req: DeleteApplicationQuestionRequest
): Promise<DeleteApplicationQuestionResponse> {
  if (!req.questionId) {
    throw new HandlerError('INVALID_ARGUMENT', 'question_id is required');
  }

  const existing = await deps.pool.query<Pick<ApplicationQuestionRow, 'rescue_id' | 'scope'>>(
    `SELECT rescue_id, scope FROM rescue.application_questions
      WHERE question_id = $1 AND deleted_at IS NULL`,
    [req.questionId]
  );
  const row = existing.rows[0];
  if (!row) {
    throw new HandlerError('NOT_FOUND', `application question ${req.questionId} not found`);
  }
  // Core questions are the shared baseline — not a rescue's to delete.
  if (row.scope === 'core' || !row.rescue_id) {
    throw new HandlerError('INVALID_ARGUMENT', 'core questions cannot be deleted');
  }
  if (
    !requirePermission(principal, RESCUE_SETTINGS_UPDATE, { rescueId: row.rescue_id as RescueId })
  ) {
    throw new HandlerError(
      'PERMISSION_DENIED',
      `'${RESCUE_SETTINGS_UPDATE}' required for this rescue`
    );
  }

  await deps.pool.query(
    `UPDATE rescue.application_questions
        SET deleted_at = now(), updated_at = now(), updated_by = $2
      WHERE question_id = $1`,
    [req.questionId, principal.userId]
  );
  return { deleted: true };
}

// --- UpdateApplicationQuestion ---------------------------------------

export async function updateApplicationQuestion(
  deps: HandlerDeps,
  principal: Principal,
  req: UpdateApplicationQuestionRequest
): Promise<UpdateApplicationQuestionResponse> {
  if (!req.questionId) {
    throw new HandlerError('INVALID_ARGUMENT', 'question_id is required');
  }

  const existing = await deps.pool.query<Pick<ApplicationQuestionRow, 'rescue_id' | 'scope'>>(
    `SELECT rescue_id, scope FROM rescue.application_questions
      WHERE question_id = $1 AND deleted_at IS NULL`,
    [req.questionId]
  );
  const row = existing.rows[0];
  if (!row) {
    throw new HandlerError('NOT_FOUND', `application question ${req.questionId} not found`);
  }
  // Core questions are the shared baseline — not a rescue's to edit.
  if (row.scope === 'core' || !row.rescue_id) {
    throw new HandlerError('FAILED_PRECONDITION', 'core questions cannot be edited');
  }
  if (
    !requirePermission(principal, RESCUE_SETTINGS_UPDATE, { rescueId: row.rescue_id as RescueId })
  ) {
    throw new HandlerError(
      'PERMISSION_DENIED',
      `'${RESCUE_SETTINGS_UPDATE}' required for this rescue`
    );
  }

  // COALESCE writes ONLY the supplied fields — an unset optional passes null
  // and the existing value is kept. options is text[]; an empty array is
  // treated as "unset" (matches createApplicationQuestion).
  const options = req.options.length > 0 ? req.options : null;
  let updated: ApplicationQuestionRow | undefined;
  try {
    await withTransaction(deps, async ({ client, publish }) => {
      const res = await client.query<ApplicationQuestionRow>(
        `
        UPDATE rescue.application_questions
           SET category      = COALESCE($2::application_question_category, category),
               question_type = COALESCE($3::application_question_type, question_type),
               question_text = COALESCE($4::text, question_text),
               help_text     = COALESCE($5::text, help_text),
               placeholder   = COALESCE($6::varchar, placeholder),
               options       = COALESCE($7::text[], options),
               display_order = COALESCE($8::integer, display_order),
               is_required   = COALESCE($9::boolean, is_required),
               is_enabled    = COALESCE($10::boolean, is_enabled),
               stage         = COALESCE($11::text, stage),
               updated_by    = $12,
               updated_at    = now(),
               version       = version + 1
         WHERE question_id = $1 AND deleted_at IS NULL
         RETURNING ${QUESTION_SELECT}
        `,
        [
          req.questionId,
          req.category ?? null,
          req.questionType ?? null,
          req.questionText ?? null,
          req.helpText ?? null,
          req.placeholder ?? null,
          options,
          req.displayOrder ?? null,
          req.isRequired ?? null,
          req.isEnabled ?? null,
          req.stage ?? null,
          principal.userId,
        ]
      );
      updated = res.rows[0];
      if (updated) {
        publish({
          type: 'rescue.applicationQuestionUpdated',
          id: `rescue.applicationQuestionUpdated.${req.questionId}.${Date.now()}`,
          payload: {
            rescueId: row.rescue_id,
            questionId: req.questionId,
            updatedBy: principal.userId,
          },
        });
      }
    });
  } catch (err) {
    // A bad category/question_type value fails the ENUM cast (22P02); a bad
    // stage value violates its CHECK constraint (23514).
    const code = (err as { code?: string }).code;
    if (code === '22P02' || code === '23514') {
      throw new HandlerError('INVALID_ARGUMENT', 'invalid category, question_type, or stage');
    }
    throw err;
  }

  if (!updated) {
    throw new HandlerError('INTERNAL', 'application question update returned no rows');
  }
  return { question: questionRowToProto(updated) };
}

// --- ReorderApplicationQuestions -------------------------------------

export async function reorderApplicationQuestions(
  deps: HandlerDeps,
  principal: Principal,
  req: ReorderApplicationQuestionsRequest
): Promise<ReorderApplicationQuestionsResponse> {
  if (!req.rescueId) {
    throw new HandlerError('INVALID_ARGUMENT', 'rescue_id is required');
  }
  if (req.questionIds.length === 0) {
    throw new HandlerError('INVALID_ARGUMENT', 'question_ids must not be empty');
  }
  if (
    !requirePermission(principal, RESCUE_SETTINGS_UPDATE, { rescueId: req.rescueId as RescueId })
  ) {
    throw new HandlerError(
      'PERMISSION_DENIED',
      `'${RESCUE_SETTINGS_UPDATE}' required for this rescue`
    );
  }

  // Every id MUST be a non-deleted, rescue-owned question. Core questions
  // (rescue_id IS NULL) are never selected here, so they cannot be reordered.
  const owned = await deps.pool.query<Pick<ApplicationQuestionRow, 'question_id'>>(
    `SELECT question_id FROM rescue.application_questions
      WHERE rescue_id = $1 AND deleted_at IS NULL`,
    [req.rescueId]
  );
  const ownedIds = new Set(owned.rows.map(r => r.question_id));
  for (const id of req.questionIds) {
    if (!ownedIds.has(id)) {
      throw new HandlerError(
        'NOT_FOUND',
        `question ${id} does not belong to rescue ${req.rescueId}`
      );
    }
  }

  await withTransaction(deps, async ({ client, publish }) => {
    // display_order becomes each id's index in the supplied list.
    for (let index = 0; index < req.questionIds.length; index += 1) {
      await client.query(
        `UPDATE rescue.application_questions
            SET display_order = $2, updated_by = $3, updated_at = now(), version = version + 1
          WHERE question_id = $1 AND rescue_id = $4 AND deleted_at IS NULL`,
        [req.questionIds[index], index, principal.userId, req.rescueId]
      );
    }
    publish({
      type: 'rescue.applicationQuestionsReordered',
      id: `rescue.applicationQuestionsReordered.${req.rescueId}.${Date.now()}`,
      payload: {
        rescueId: req.rescueId,
        questionIds: req.questionIds,
        reorderedBy: principal.userId,
      },
    });
  });

  const res = await deps.pool.query<ApplicationQuestionRow>(
    `SELECT ${QUESTION_SELECT}
       FROM rescue.application_questions
      WHERE rescue_id = $1 AND question_id = ANY($2::uuid[]) AND deleted_at IS NULL
      ORDER BY display_order ASC`,
    [req.rescueId, req.questionIds]
  );
  return { questions: res.rows.map(questionRowToProto) };
}
