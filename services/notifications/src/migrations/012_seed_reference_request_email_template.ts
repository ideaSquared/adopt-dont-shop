import type { MigrationBuilder } from 'node-pg-migrate';

// Seeds the `reference_request` email template (#1937, step 3 of #1754).
//
// service.applications asks SendEmail for this template by name when rescue staff send a reference
// request. The email names the rescue and the applicant's first name only, and links to the page
// where the referee answers. {{responseUrl}} carries a one-time token: the template shows it only
// in the link, and the producer never puts it in an event.
//
// Variables: rescueName, applicantFirstName, responseUrl, expiryDays. The renderer HTML-escapes
// every {{var}}, the URL included: it is base64url, so escaping leaves it unchanged.
//
// Idempotent on the unique template name. A shipped template is edited through the admin
// template API, never by editing this file.

const TEMPLATE_ID = '5b7c2a1e-3f64-4d0a-9a55-6e0d1f8c9b21';

const HTML = `<p>Hello,</p>
<p>{{applicantFirstName}} has applied to adopt a pet from {{rescueName}} and named you as a reference.</p>
<p>{{rescueName}} would be grateful if you could answer a few short questions about {{applicantFirstName}}. You do not need an account.</p>
<p><a href="{{responseUrl}}">Answer the reference request</a></p>
<p>This link can be used once and stops working in {{expiryDays}} days. If you were not expecting this email, you can ignore it.</p>`;

const TEXT = `Hello,

{{applicantFirstName}} has applied to adopt a pet from {{rescueName}} and named you as a reference.

{{rescueName}} would be grateful if you could answer a few short questions about {{applicantFirstName}}. You do not need an account.

Answer the reference request: {{responseUrl}}

This link can be used once and stops working in {{expiryDays}} days. If you were not expecting this email, you can ignore it.`;

export const up = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.sql(`
    INSERT INTO email_templates
      (template_id, name, description, type, category, status, subject, html_content, text_content, variables)
    VALUES (
      '${TEMPLATE_ID}',
      'reference_request',
      'Asks a referee named on an adoption application to answer a short reference form.',
      'transactional',
      'application_update',
      'active',
      '{{rescueName}} would like a reference for {{applicantFirstName}}',
      $html$${HTML}$html$,
      $text$${TEXT}$text$,
      '["rescueName","applicantFirstName","responseUrl","expiryDays"]'::jsonb
    )
    ON CONFLICT (name) DO NOTHING
  `);
};

export const down = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.sql(`DELETE FROM email_templates WHERE template_id = '${TEMPLATE_ID}'`);
};
