// Real-Postgres coverage for the `reference_request` template seeded by migration 012 (#1937):
// SendEmail resolves it by name, and the rendered email names the rescue and the applicant's first
// name and links to the response page.
//
// Skipped (not silently passed) when DATABASE_URL isn't set — see docs/testing.md.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestDatabase, type TestDatabase } from '@adopt-dont-shop/test-utils';

import { renderEmailTemplate } from './renderer.js';
import { findActiveTemplate } from './templates.js';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

const LINK = 'https://adopt.example.org/reference-response/abc_DEF-123';

describe.skipIf(!process.env.DATABASE_URL)('reference_request template (real Postgres)', () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase({
      schemaPrefix: 'notifications',
      migrationsDir: MIGRATIONS_DIR,
      registerTsxLoader: true,
    });
  }, 120_000);
  afterAll(async () => {
    await db.drop();
  });

  const render = async () => {
    const template = await findActiveTemplate(db.pool, 'reference_request');
    if (template === null) {
      throw new Error('reference_request template not seeded');
    }
    return renderEmailTemplate(template, {
      rescueName: 'Happy Tails Rescue',
      applicantFirstName: 'Alex',
      responseUrl: LINK,
      expiryDays: 14,
    });
  };

  it('is an active template that SendEmail can resolve by name', async () => {
    await expect(findActiveTemplate(db.pool, 'reference_request')).resolves.toMatchObject({
      name: 'reference_request',
      status: 'active',
    });
  });

  it('names the rescue and the applicant by first name in the subject', async () => {
    const { subject } = await render();

    expect(subject).toBe('Happy Tails Rescue would like a reference for Alex');
  });

  it('links to the response page in both the html and the text body', async () => {
    const { htmlContent, textContent } = await render();

    expect(htmlContent).toContain(`href="${LINK}"`);
    expect(htmlContent).toContain('Happy Tails Rescue');
    expect(htmlContent).toContain('Alex');
    expect(textContent).toContain(LINK);
    expect(`${htmlContent}${textContent}`).not.toMatch(/\{\{/);
  });

  it('escapes the variables it renders into html', async () => {
    const template = await findActiveTemplate(db.pool, 'reference_request');
    const { htmlContent } = renderEmailTemplate(template!, {
      rescueName: '<script>x</script>',
      applicantFirstName: 'Alex',
      responseUrl: LINK,
      expiryDays: 14,
    });

    expect(htmlContent).not.toContain('<script>');
  });
});
