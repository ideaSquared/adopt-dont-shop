import type { MigrationBuilder } from 'node-pg-migrate';

// Seeds the `reference_request_reminder` email template (#1938, step 4 of #1754).
//
// service.applications asks SendEmail for this template by name, once per reference request, when
// a referee has not answered a week after the first email. Same variables and the same rules as
// `reference_request` (migration 012): the rescue name and the applicant's first name only, and a
// link whose one-time token appears nowhere but in this email.
//
// Variables: rescueName, applicantFirstName, responseUrl, expiryIn (time the link has left, e.g.
// "7 days" or "1 day").
//
// Idempotent on the unique template name. A shipped template is edited through the admin
// template API, never by editing this file.

const TEMPLATE_ID = '8d3e6f14-2a97-4c5b-b1d0-7f2a9e4c6b38';

const HTML = `<p>Hello,</p>
<p>This is a reminder. {{rescueName}} asked you for a reference for {{applicantFirstName}}, who has applied to adopt a pet, and has not had an answer yet.</p>
<p>It takes a few short questions and you do not need an account.</p>
<p><a href="{{responseUrl}}">Answer the reference request</a></p>
<p>This link works alongside the one in the earlier email, and either can be used. The request can be answered once, and stops working in {{expiryIn}}. If you were not expecting this email, you can ignore it.</p>`;

const TEXT = `Hello,

This is a reminder. {{rescueName}} asked you for a reference for {{applicantFirstName}}, who has applied to adopt a pet, and has not had an answer yet.

It takes a few short questions and you do not need an account.

Answer the reference request: {{responseUrl}}

This link works alongside the one in the earlier email, and either can be used. The request can be answered once, and stops working in {{expiryIn}}. If you were not expecting this email, you can ignore it.`;

export const up = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.sql(`
    INSERT INTO email_templates
      (template_id, name, description, type, category, status, subject, html_content, text_content, variables)
    VALUES (
      '${TEMPLATE_ID}',
      'reference_request_reminder',
      'Reminds a referee who has not yet answered a reference request.',
      'transactional',
      'application_update',
      'active',
      'Reminder: {{rescueName}} would like a reference for {{applicantFirstName}}',
      $html$${HTML}$html$,
      $text$${TEXT}$text$,
      '["rescueName","applicantFirstName","responseUrl","expiryIn"]'::jsonb
    )
    ON CONFLICT (name) DO NOTHING
  `);
};

export const down = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.sql(`DELETE FROM email_templates WHERE template_id = '${TEMPLATE_ID}'`);
};
