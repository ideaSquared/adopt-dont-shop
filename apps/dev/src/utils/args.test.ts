import type { Field } from '@ideasquared/ops';
import { describe, expect, it } from 'vitest';

import { parseArgs } from './args';

const field = (overrides: Partial<Field>): Field => ({
  name: 'name',
  type: 'string',
  required: false,
  description: '',
  ...overrides,
});

const RESCUE_ID = '44444444-4444-4444-8444-444444444444';

describe('parseArgs', () => {
  it('turns form values into the request, leaving out optional fields left empty', () => {
    const fields = [
      field({ name: 'rescueId', type: 'id', required: true }),
      field({ name: 'count', type: 'number' }),
      field({ name: 'stage', type: 'string' }),
    ];
    expect(parseArgs(fields, { rescueId: RESCUE_ID, count: '3', stage: '' })).toEqual({
      success: true,
      args: { rescueId: RESCUE_ID, count: 3 },
    });
  });

  it('names each field that is missing or malformed', () => {
    const fields = [
      field({ name: 'rescueId', type: 'id', required: true }),
      field({ name: 'petId', type: 'id' }),
      field({ name: 'count', type: 'number' }),
    ];
    expect(parseArgs(fields, { rescueId: '', petId: 'not-a-uuid', count: 'many' })).toEqual({
      success: false,
      errors: {
        rescueId: 'Required',
        petId: 'Must be a UUID',
        count: 'Must be a whole number',
      },
    });
  });

  it('passes booleans and enum values through', () => {
    const fields = [
      field({ name: 'notify', type: 'boolean' }),
      field({ name: 'stage', type: 'enum', values: ['under_review', 'approved'] }),
    ];
    expect(parseArgs(fields, { notify: true, stage: 'approved' })).toEqual({
      success: true,
      args: { notify: true, stage: 'approved' },
    });
    expect(parseArgs(fields, { stage: 'lost' })).toEqual({
      success: false,
      errors: { stage: 'Choose one of the listed values' },
    });
  });
});
