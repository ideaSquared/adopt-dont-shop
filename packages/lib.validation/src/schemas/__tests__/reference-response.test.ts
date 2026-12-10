import {
  MAX_REFERENCE_CONCERNS_LENGTH,
  ReferenceResponseSchema,
  REFERENCE_RESPONSE_MAX_KNOWN_MONTHS,
} from '../reference-response';

const VALID = {
  knownForMonths: 30,
  relationship: 'Former neighbour',
  suitabilityRating: 4,
  concerns: 'None.',
  consentToContact: true,
};

describe('ReferenceResponseSchema', () => {
  it('accepts a complete answer', () => {
    expect(ReferenceResponseSchema.parse(VALID)).toEqual(VALID);
  });

  it('treats concerns as optional and drops blank ones', () => {
    const { concerns: _omitted, ...withoutConcerns } = VALID;
    expect(ReferenceResponseSchema.parse(withoutConcerns).concerns).toBeUndefined();
    expect(ReferenceResponseSchema.parse({ ...VALID, concerns: '   ' }).concerns).toBeUndefined();
  });

  it('trims the free-text fields', () => {
    const parsed = ReferenceResponseSchema.parse({
      ...VALID,
      relationship: '  Friend  ',
      concerns: '  A note  ',
    });
    expect(parsed.relationship).toBe('Friend');
    expect(parsed.concerns).toBe('A note');
  });

  it.each([
    ['a missing relationship', { ...VALID, relationship: undefined }],
    ['a blank relationship', { ...VALID, relationship: '   ' }],
    ['a rating below 1', { ...VALID, suitabilityRating: 0 }],
    ['a rating above 5', { ...VALID, suitabilityRating: 6 }],
    ['a fractional rating', { ...VALID, suitabilityRating: 3.5 }],
    ['negative months known', { ...VALID, knownForMonths: -1 }],
    [
      'an implausible time known',
      { ...VALID, knownForMonths: REFERENCE_RESPONSE_MAX_KNOWN_MONTHS + 1 },
    ],
    ['over-long concerns', { ...VALID, concerns: 'x'.repeat(MAX_REFERENCE_CONCERNS_LENGTH + 1) }],
    ['a missing consent answer', { ...VALID, consentToContact: undefined }],
    ['a non-boolean consent answer', { ...VALID, consentToContact: 'yes' }],
  ])('rejects %s', (_name, input) => {
    expect(ReferenceResponseSchema.safeParse(input).success).toBe(false);
  });

  it('rejects fields it does not know about', () => {
    expect(ReferenceResponseSchema.safeParse({ ...VALID, email: 'a@b.co' }).success).toBe(false);
  });
});
