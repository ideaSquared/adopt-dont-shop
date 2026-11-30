// The only data a foster or volunteer application collects (#1920): why, past
// experience, other pets and children (yes/no), which species the applicant is
// comfortable with, and availability. No documents and no home address. The
// schema is strict (unknown keys are rejected) and the raw JSON is size-capped
// before it is parsed, so the column can never hold a free-form blob.

import { z } from 'zod';

import { PET_TYPES } from '@adopt-dont-shop/lib.types';

import { HandlerError } from './handlers.js';

export const MAX_ANSWERS_JSON_LENGTH = 4096;

const shortText = (max: number) => z.string().trim().min(1).max(max);

export const recruitmentAnswersSchema = z.strictObject({
  reason: shortText(1000),
  experience: shortText(1000),
  hasOtherPets: z.boolean(),
  hasChildren: z.boolean(),
  speciesComfort: z
    .array(z.enum(PET_TYPES))
    .min(1)
    .max(PET_TYPES.length)
    .refine(list => new Set(list).size === list.length, 'species must be unique'),
  availability: shortText(500),
});

export type RecruitmentAnswers = z.infer<typeof recruitmentAnswersSchema>;

const parseJson = (raw: string): unknown => {
  try {
    return JSON.parse(raw);
  } catch {
    throw new HandlerError('INVALID_ARGUMENT', 'answers_json must be valid JSON');
  }
};

export function parseRecruitmentAnswers(raw: string): RecruitmentAnswers {
  if (raw.length > MAX_ANSWERS_JSON_LENGTH) {
    throw new HandlerError(
      'INVALID_ARGUMENT',
      `answers_json must be at most ${MAX_ANSWERS_JSON_LENGTH} characters`
    );
  }
  const result = recruitmentAnswersSchema.safeParse(parseJson(raw));
  if (!result.success) {
    const fields = [
      ...new Set(result.error.issues.map(issue => issue.path.join('.') || 'answers')),
    ];
    throw new HandlerError('INVALID_ARGUMENT', `invalid answers: ${fields.join(', ')}`);
  }
  return result.data;
}
