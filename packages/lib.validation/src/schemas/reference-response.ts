import { z } from 'zod';

// The referee's answers to a reference request (#1936, step 2 of #1754). The referee has no
// account and answers once through a token link, so this is the single contract shared by the
// gateway route and the applications service handler. About five short fields, per the approved
// decisions on #1754: how long they have known the applicant, relationship, suitability rating,
// concerns in free text, and consent to be contacted.

export const MAX_REFERENCE_RELATIONSHIP_LENGTH = 100;
export const MAX_REFERENCE_CONCERNS_LENGTH = 2000;
// 100 years: a ceiling against nonsense, not a rule about real relationships.
export const REFERENCE_RESPONSE_MAX_KNOWN_MONTHS = 1200;

// Blank free text is "no answer", so it is stored as absent rather than as an empty string.
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((value) => (value === undefined || value === '' ? undefined : value));

export const ReferenceResponseSchema = z.strictObject({
  knownForMonths: z.int().min(0).max(REFERENCE_RESPONSE_MAX_KNOWN_MONTHS),
  relationship: z.string().trim().min(1).max(MAX_REFERENCE_RELATIONSHIP_LENGTH),
  // 1 (not suitable) to 5 (highly suitable).
  suitabilityRating: z.int().min(1).max(5),
  concerns: optionalText(MAX_REFERENCE_CONCERNS_LENGTH),
  consentToContact: z.boolean(),
});

export type ReferenceResponse = z.infer<typeof ReferenceResponseSchema>;
