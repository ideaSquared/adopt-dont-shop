import { z } from 'zod';

/**
 * Adoption agreement templates: the rules a rescue's text must meet, and how that text is laid
 * out. The template is plain text, never HTML: blank lines separate paragraphs and a paragraph
 * that starts with `#` is a heading.
 *
 * Mirrors services/applications/src/domain/agreement-template-format.ts (what may be saved) and
 * agreement-pdf.ts (how it is drawn and which characters the PDF font has).
 */

export const AGREEMENT_TITLE_MAX_CHARS = 200;
export const AGREEMENT_BODY_MAX_CHARS = 20_000;

export const AGREEMENT_MERGE_FIELDS = ['adopter_name', 'pet_name', 'rescue_name'] as const;

export type AgreementMergeField = (typeof AGREEMENT_MERGE_FIELDS)[number];
export type AgreementMergeValues = Record<AgreementMergeField, string>;

const isMergeField = (key: string): key is AgreementMergeField =>
  AGREEMENT_MERGE_FIELDS.some((field) => field === key);

const fillMergeFields = (text: string, valueOf: (field: AgreementMergeField) => string): string =>
  text.replace(/\{\{(\w+)\}\}/g, (match, key: string) =>
    isMergeField(key) ? valueOf(key) : match
  );

// The server counts code points, not UTF-16 units.
const codePointLength = (text: string): number => Array.from(text).length;

const hasUnknownMergeField = (text: string): boolean =>
  /\{\{|\}\}/.test(fillMergeFields(text, () => ''));

// The signed PDF's fonts cover Latin, Greek and Cyrillic text. Signing fails on anything else, so
// an agreement containing it could be saved but never signed.
const NOT_IN_PDF_FONT =
  /[^\n\t\u0020-\u007e\u00a0-\u00ff\u20ac\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u017d\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u017e\u0178\u0100-\u024f\u02bb\u02bc\u0370-\u0377\u037a-\u037f\u0384-\u038a\u038c\u038e-\u03a1\u03a3-\u03e1\u03f0-\u03ff\u0400-\u0482\u048a-\u052f\u1e00-\u1eff]/gu;
const MAX_CHARACTERS_LISTED = 5;

const charactersNotInPdf = (text: string): string[] =>
  Array.from(new Set(text.normalize('NFC').match(NOT_IN_PDF_FONT) ?? []));

const templateText = (label: string, blankMessage: string, maxChars: number) =>
  z.string().superRefine((text, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: 'custom', message });

    if (text.trim() === '') {
      fail(blankMessage);
      return;
    }
    if (codePointLength(text) > maxChars) {
      fail(`${label} must be ${maxChars.toLocaleString('en-GB')} characters or fewer`);
      return;
    }
    if (hasUnknownMergeField(text)) {
      const allowed = AGREEMENT_MERGE_FIELDS.map((field) => `{{${field}}}`).join(', ');
      fail(`Unknown merge field. You can use ${allowed}`);
      return;
    }
    const unsupported = charactersNotInPdf(text);
    if (unsupported.length > 0) {
      const listed = unsupported.slice(0, MAX_CHARACTERS_LISTED).join(' ');
      fail(`Remove characters the signed PDF cannot show: ${listed}`);
    }
  });

export const AgreementTemplateFormSchema = z.object({
  title: z
    .string()
    .trim()
    .pipe(templateText('Title', 'Enter a title', AGREEMENT_TITLE_MAX_CHARS)),
  body: z
    .string()
    .transform((body) => body.replace(/\r\n?/g, '\n'))
    .pipe(templateText('Agreement text', 'Enter the agreement text', AGREEMENT_BODY_MAX_CHARS)),
});

export const AgreementTemplateVersionSummarySchema = z.object({
  versionId: z.string(),
  versionNumber: z.number(),
  title: z.string(),
  createdAt: z.string(),
});

export const AgreementTemplateVersionSchema = AgreementTemplateVersionSummarySchema.extend({
  body: z.string(),
});

export const AgreementSettingsSchema = z.object({ enabled: z.boolean() });

export type AgreementTemplateForm = z.infer<typeof AgreementTemplateFormSchema>;
export type AgreementTemplateVersion = z.infer<typeof AgreementTemplateVersionSchema>;
export type AgreementTemplateVersionSummary = z.infer<typeof AgreementTemplateVersionSummarySchema>;
export type AgreementSettings = z.infer<typeof AgreementSettingsSchema>;

export type AgreementBlock = { kind: 'heading' | 'paragraph'; text: string };

/** Replaces the merge fields in a single piece of text, such as the title. */
export const fillAgreementMergeFields = (text: string, values: AgreementMergeValues): string =>
  fillMergeFields(text, (field) => values[field]);

/** Fills the merge fields and splits the text into the blocks the signed PDF shows. */
export const renderAgreementText = (body: string, values: AgreementMergeValues): AgreementBlock[] =>
  fillAgreementMergeFields(body, values)
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph !== '')
    .map((paragraph) => {
      const heading = /^#+\s*/.exec(paragraph);
      return heading === null
        ? { kind: 'paragraph', text: paragraph }
        : { kind: 'heading', text: paragraph.slice(heading[0].length) };
    });
