/**
 * Schema-level tests for adoption fee validation (ADS-578).
 *
 * The form layer mirrors this regex, but the schema is the source of
 * truth: any value that survives PetCreateDataSchema.parse must be a
 * non-negative decimal with at most two fractional digits.
 */

import { describe, expect, it } from 'vitest';
import {
  AdoptionFeeStringSchema,
  PetCreateDataSchema,
  PetSchema,
  PetUpdateDataSchema,
} from './schemas';

describe('AdoptionFeeStringSchema', () => {
  it.each(['0', '150', '150.0', '150.5', '150.00', '0.99'])('accepts %s', (value) => {
    expect(AdoptionFeeStringSchema.safeParse(value).success).toBe(true);
  });

  it.each(['free', '£150', 'tbd', '-100', '1.234', '1e5', ''])('rejects %s', (value) => {
    expect(AdoptionFeeStringSchema.safeParse(value).success).toBe(false);
  });
});

describe('PetCreateDataSchema adoptionFee field', () => {
  const validBase = {
    name: 'Rex',
    type: 'dog' as const,
    breed: 'Labrador',
    gender: 'male' as const,
    size: 'medium' as const,
    color: 'Brown',
    rescueId: 'rescue-1',
  };

  it('accepts an omitted adoption fee', () => {
    expect(PetCreateDataSchema.safeParse(validBase).success).toBe(true);
  });

  it('accepts a valid numeric adoption fee string', () => {
    expect(PetCreateDataSchema.safeParse({ ...validBase, adoptionFee: '150.00' }).success).toBe(
      true
    );
  });

  it('rejects a non-numeric adoption fee string', () => {
    expect(PetCreateDataSchema.safeParse({ ...validBase, adoptionFee: '£150' }).success).toBe(
      false
    );
  });
});

describe('PetSchema images', () => {
  // The gateway sends images as { url, is_primary, order_index } only
  // (services/gateway/src/routes/pets-view.ts), so the schema must accept that.
  const gatewayPet = {
    pet_id: '00000000-0000-4000-8000-000000000001',
    name: 'Luna',
    rescue_id: '00000000-0000-4000-8000-000000000002',
    type: 'cat',
    status: 'available',
    gender: 'female',
    size: 'small',
    age_group: 'young',
    images: [{ url: 'https://example.com/luna.jpg', is_primary: true, order_index: 0 }],
  };

  it('accepts images in the shape the gateway returns', () => {
    expect(PetSchema.safeParse(gatewayPet).success).toBe(true);
  });

  it('keeps the application cap the gateway returns to staff', () => {
    const parsed = PetSchema.parse({ ...gatewayPet, max_open_applications: 5 });
    expect(parsed.max_open_applications).toBe(5);
  });

  it('reads a pet with no cap', () => {
    const parsed = PetSchema.parse({ ...gatewayPet, max_open_applications: null });
    expect(parsed.max_open_applications).toBeNull();
  });
});

describe('PetUpdateDataSchema application cap', () => {
  it('accepts a cap and null to remove it', () => {
    expect(PetUpdateDataSchema.safeParse({ max_open_applications: 3 }).success).toBe(true);
    expect(PetUpdateDataSchema.safeParse({ max_open_applications: null }).success).toBe(true);
  });

  it.each([0, -1, 1.5])('rejects %s', (value) => {
    expect(PetUpdateDataSchema.safeParse({ max_open_applications: value }).success).toBe(false);
  });
});
