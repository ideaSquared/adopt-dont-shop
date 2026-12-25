import { z } from 'zod';

export const TYPED_NAME_MIN_CHARS = 2;
export const TYPED_NAME_MAX_CHARS = 200;

// The server counts code points, not UTF-16 units.
const codePointLength = (text: string): number => Array.from(text).length;

/** What the adopter fills in to sign. Mirrors the checks in the applications service. */
export const SignAgreementFormSchema = z.object({
  typedName: z
    .string()
    .trim()
    .refine((name) => codePointLength(name) >= TYPED_NAME_MIN_CHARS, 'Enter your full name')
    .refine(
      (name) => codePointLength(name) <= TYPED_NAME_MAX_CHARS,
      `Your name must be ${TYPED_NAME_MAX_CHARS} characters or fewer`
    ),
  consent: z.literal(true),
});

/** The agreement an adopter is asked to sign. The merge fields in the text are unfilled. */
export const AgreementToSignSchema = z.object({
  templateVersionId: z.string(),
  title: z.string(),
  body: z.string(),
  petName: z.string(),
  rescueName: z.string(),
  // Changes with the version or either name. Absent from a server that predates it.
  contentSha256: z.string().optional(),
});

export const SignedAgreementSchema = z.object({
  agreementId: z.string(),
  signedAt: z.string(),
});

/** Where one application stands with its rescue's agreement, for the rescue's staff. */
export const AgreementStatusSchema = z.object({
  enabled: z.boolean(),
  awaitingSignature: z.boolean(),
  // The adopter cannot sign until the rescue changes this name. Absent from an older server.
  petNameUnprintable: z.boolean().optional(),
  rescueNameUnprintable: z.boolean().optional(),
  // Set once signed, even if the rescue has switched agreements off since.
  agreement: SignedAgreementSchema.extend({ templateVersionNumber: z.number() }).nullable(),
});

export type SignAgreementForm = z.infer<typeof SignAgreementFormSchema>;
export type AgreementToSign = z.infer<typeof AgreementToSignSchema>;
export type SignedAgreement = z.infer<typeof SignedAgreementSchema>;
export type AgreementStatus = z.infer<typeof AgreementStatusSchema>;
export type SignAgreementRequest = SignAgreementForm &
  Pick<AgreementToSign, 'templateVersionId' | 'contentSha256'>;
