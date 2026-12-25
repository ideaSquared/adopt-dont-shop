// Validation for rescue-authored adoption agreement template text (issue #1951).
//
// The template is plain text: blank-line paragraphs, `#` heading lines and a
// closed set of `{{merge_field}}` placeholders. It is stored and returned as
// text and is NEVER HTML; whatever renders it later (PDF, web page) must treat
// it as text and escape it. Validation is pure so the handler stays a thin
// guard-clause pipeline.

import { isRenderableAgreementText } from './agreement-pdf.js';

export const AGREEMENT_BODY_MAX_CHARS = 20_000;
export const AGREEMENT_TITLE_MAX_CHARS = 200;

export const AGREEMENT_MERGE_FIELDS = ['adopter_name', 'pet_name', 'rescue_name'] as const;

export type AgreementTemplateInput = { title: string; body: string };

export type AgreementTemplateValidation =
  { ok: true; title: string; body: string } | { ok: false; reason: string };

const KNOWN_MERGE_FIELD = new RegExp(`\\{\\{(?:${AGREEMENT_MERGE_FIELDS.join('|')})\\}\\}`, 'g');

// C0 controls other than tab, LF and CR, plus DEL. NUL would also make Postgres reject the row.
// eslint-disable-next-line no-control-regex -- the point of the pattern is to match control characters
const DISALLOWED_CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

// Postgres char_length counts code points, not UTF-16 units; match it so the
// handler limit and the CHECK constraint agree.
const codePointLength = (text: string): number => Array.from(text).length;

export function validateAgreementTemplate(
  input: AgreementTemplateInput
): AgreementTemplateValidation {
  const title = input.title.trim();
  if (title === '') {
    return { ok: false, reason: 'title is required' };
  }
  if (codePointLength(title) > AGREEMENT_TITLE_MAX_CHARS) {
    return { ok: false, reason: `title must be at most ${AGREEMENT_TITLE_MAX_CHARS} characters` };
  }

  // One canonical line ending so the stored text and its hash do not depend on the editor's OS.
  const body = input.body.replace(/\r\n?/g, '\n');
  if (body.trim() === '') {
    return { ok: false, reason: 'body is required' };
  }
  if (codePointLength(body) > AGREEMENT_BODY_MAX_CHARS) {
    return { ok: false, reason: `body must be at most ${AGREEMENT_BODY_MAX_CHARS} characters` };
  }
  if (DISALLOWED_CONTROL_CHARS.test(title) || DISALLOWED_CONTROL_CHARS.test(body)) {
    return { ok: false, reason: 'text must not contain control characters' };
  }

  // Signing refuses text the PDF font cannot draw, so it must not be saved in the first place.
  if (!isRenderableAgreementText(title) || !isRenderableAgreementText(body)) {
    return {
      ok: false,
      reason:
        'text contains characters the signed agreement cannot display; use Latin, Greek or Cyrillic letters and no emoji',
    };
  }

  // Any `{{` or `}}` left once the known fields are removed is an unknown or malformed field.
  const withoutKnownFields = `${title}\n${body}`.replace(KNOWN_MERGE_FIELD, '');
  if (withoutKnownFields.includes('{{') || withoutKnownFields.includes('}}')) {
    return {
      ok: false,
      reason: `unknown merge field; allowed fields are ${AGREEMENT_MERGE_FIELDS.map(f => `{{${f}}}`).join(', ')}`,
    };
  }

  return { ok: true, title, body };
}
