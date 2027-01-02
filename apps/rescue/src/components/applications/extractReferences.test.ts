import { describe, expect, it } from 'vitest';
import { extractReferences, FORM_REFERENCE_ID } from './extractReferences';

const extract = (data: Record<string, unknown>) =>
  extractReferences({ id: 'app-1' }, path =>
    path
      .split('.')
      .reduce<unknown>(
        (value, key) =>
          typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined,
        data
      )
  );

describe('extractReferences', () => {
  it('lists the reference the adopter named in the application form', () => {
    const references = extract({
      answers: {
        reference_name: 'Sam Referee',
        reference_contact: 'sam.referee@example.com',
        reference_relationship: 'Neighbour',
      },
    });

    expect(references).toEqual([
      expect.objectContaining({
        id: FORM_REFERENCE_ID,
        contactName: 'Sam Referee',
        contactInfo: 'sam.referee@example.com - Neighbour',
        status: 'pending',
      }),
    ]);
  });

  it('lists nothing when the form names no reference', () => {
    expect(extract({ answers: { why_adopt: 'We have a garden.', reference_name: ' ' } })).toEqual(
      []
    );
  });

  it('keeps the ids of a references list and does not add the form reference to it', () => {
    const references = extract({
      references: { personal: [{ name: 'Ada Example' }, { name: 'Grace Example' }] },
      answers: { reference_name: 'Sam Referee' },
    });

    expect(references.map(({ id, contactName }) => [id, contactName])).toEqual([
      ['ref-0', 'Ada Example'],
      ['ref-1', 'Grace Example'],
    ]);
  });
});
