import { describe, expect, it } from 'vitest';

import { PetsV1, type Pet } from '@adopt-dont-shop/proto';

import {
  listToEnvelope,
  petToView,
  viewToCreateRequest,
  viewToUpdateRequest,
} from './pets-view.js';

function makePet(overrides: Partial<Pet> = {}): Pet {
  return {
    petId: 'pet-1',
    name: 'Rex',
    rescueId: 'rsc-1',
    type: PetsV1.PetType.PET_TYPE_DOG,
    status: PetsV1.PetStatus.PET_STATUS_AVAILABLE,
    gender: PetsV1.PetGender.PET_GENDER_MALE,
    size: PetsV1.PetSize.PET_SIZE_LARGE,
    ageGroup: PetsV1.PetAgeGroup.PET_AGE_GROUP_ADULT,
    archived: false,
    featured: true,
    priorityListing: false,
    specialNeeds: false,
    houseTrained: true,
    temperamentJson: '[]',
    tagsJson: '[]',
    extraJson: '{}',
    viewCount: 3,
    favoriteCount: 1,
    applicationCount: 0,
    createdAt: '2026-06-01T00:00:00.000Z',
    updatedAt: '2026-06-02T00:00:00.000Z',
    ...overrides,
  } as Pet;
}

describe('petToView', () => {
  it('renames fields to snake_case and lowercases the enum tokens', () => {
    const v = petToView(makePet());
    expect(v).toMatchObject({
      pet_id: 'pet-1',
      name: 'Rex',
      rescue_id: 'rsc-1',
      type: 'dog',
      status: 'available',
      gender: 'male',
      size: 'large',
      age_group: 'adult',
      featured: true,
      house_trained: true,
      view_count: 3,
    });
  });

  it('maps multi-word enum values to snake_case tokens', () => {
    const v = petToView(makePet({ status: PetsV1.PetStatus.PET_STATUS_MEDICAL_HOLD }));
    expect(v.status).toBe('medical_hold');
  });

  it('omits enum fields that are UNSPECIFIED', () => {
    const v = petToView(makePet({ status: PetsV1.PetStatus.PET_STATUS_UNSPECIFIED }));
    expect('status' in v).toBe(false);
  });

  it('parses the temperament/tags JSON arrays and unpacks extra_json long-tail', () => {
    const v = petToView(
      makePet({
        temperamentJson: '["calm","friendly"]',
        tagsJson: '["puppy"]',
        extraJson: '{"good_with_children":true,"vaccination_status":"up_to_date"}',
      })
    );
    expect(v.temperament).toEqual(['calm', 'friendly']);
    expect(v.tags).toEqual(['puppy']);
    expect(v.good_with_children).toBe(true);
    expect(v.vaccination_status).toBe('up_to_date');
  });

  it('lets core proto fields win over extra_json on conflict', () => {
    const v = petToView(makePet({ name: 'Rex', extraJson: '{"name":"STALE"}' }));
    expect(v.name).toBe('Rex');
  });

  it('formats adoption_fee from minor units', () => {
    const v = petToView(makePet({ adoptionFeeMinor: 12500 }));
    expect(v.adoption_fee).toBe('125.00');
  });

  it('derives images objects from extra_json.image_urls, marking the first primary', () => {
    const v = petToView(
      makePet({ extraJson: '{"image_urls":["https://cdn/a.jpg","https://cdn/b.jpg"]}' })
    );
    expect(v.images).toEqual([
      { url: 'https://cdn/a.jpg', is_primary: true, order_index: 0 },
      { url: 'https://cdn/b.jpg', is_primary: false, order_index: 1 },
    ]);
  });

  it('reads image_urls only: a legacy bare `images` list is not a second source', () => {
    const v = petToView(
      makePet({
        extraJson: '{"image_urls":["https://cdn/a.jpg"],"images":["https://cdn/c.jpg"]}',
      })
    );
    expect(v.images).toEqual([{ url: 'https://cdn/a.jpg', is_primary: true, order_index: 0 }]);
  });

  it('omits images entirely when the pet has none', () => {
    const v = petToView(makePet());
    expect('images' in v).toBe(false);
  });
});

describe('listToEnvelope', () => {
  it('wraps pets in the { success, data, meta } envelope and surfaces hasNext from the cursor', () => {
    const env = listToEnvelope({
      pets: [makePet(), makePet({ petId: 'pet-2' })],
      nextCursor: 'abc',
    } as PetsV1.ListPetsResponse);
    expect(env.success).toBe(true);
    expect(env.data).toHaveLength(2);
    expect(env.data[0]).toMatchObject({ pet_id: 'pet-1', status: 'available' });
    expect(env.meta.hasNext).toBe(true);
    expect(env.meta.hasPrev).toBe(false);
  });

  it('reports hasNext false when there is no cursor', () => {
    const env = listToEnvelope({ pets: [makePet()] } as PetsV1.ListPetsResponse);
    expect(env.meta.hasNext).toBe(false);
  });
});

describe('viewToCreateRequest', () => {
  it('maps the frontend snake_case/token payload to the proto request', () => {
    const req = viewToCreateRequest({
      name: 'Rex',
      rescue_id: 'rsc-1',
      type: 'dog',
      gender: 'male',
      size: 'large',
      age_group: 'adult',
      short_description: 'good boy',
      age_years: 3,
      house_trained: true,
      temperament: ['friendly', 'calm'],
      tags: ['puppy'],
      adoption_fee: '125.00',
      good_with_children: true,
      vaccination_status: 'up_to_date',
    });
    expect(req).toMatchObject({
      name: 'Rex',
      rescueId: 'rsc-1',
      type: PetsV1.PetType.PET_TYPE_DOG,
      gender: PetsV1.PetGender.PET_GENDER_MALE,
      size: PetsV1.PetSize.PET_SIZE_LARGE,
      ageGroup: PetsV1.PetAgeGroup.PET_AGE_GROUP_ADULT,
      shortDescription: 'good boy',
      ageYears: 3,
      houseTrained: true,
      temperamentJson: '["friendly","calm"]',
      tagsJson: '["puppy"]',
      adoptionFeeMinor: 12500,
    });
    // long-tail fields the core message lacks go into extra_json.
    expect(JSON.parse(req.extraJson)).toEqual({
      good_with_children: true,
      vaccination_status: 'up_to_date',
    });
  });

  it('accepts the SCREAMING proto enum form too, and unknown → UNSPECIFIED', () => {
    expect(viewToCreateRequest({ type: 'PET_TYPE_CAT' }).type).toBe(PetsV1.PetType.PET_TYPE_CAT);
    expect(viewToCreateRequest({ type: 'platypus' }).type).toBe(
      PetsV1.PetType.PET_TYPE_UNSPECIFIED
    );
  });
});

describe('viewToCreateRequest breed names', () => {
  it('carries the breed names the rescue app sends into the gRPC request', () => {
    const req = viewToCreateRequest({
      name: 'Buddy',
      type: 'dog',
      breed: 'Labrador Retriever',
      secondaryBreed: 'Poodle',
    });
    expect(req.breedName).toBe('Labrador Retriever');
    expect(req.secondaryBreedName).toBe('Poodle');
  });

  it('also accepts the snake_case secondary_breed the pet view uses', () => {
    expect(viewToCreateRequest({ secondary_breed: 'Poodle' }).secondaryBreedName).toBe('Poodle');
  });

  it('leaves the names unset when the body has none, or a blank one', () => {
    expect(viewToCreateRequest({ name: 'Buddy' }).breedName).toBeUndefined();
    expect(viewToCreateRequest({ breed: '' }).breedName).toBeUndefined();
  });

  it('still forwards an explicit breed_id untouched', () => {
    const req = viewToCreateRequest({ breed_id: 'b-1', secondary_breed_id: 'b-2' });
    expect(req.breedId).toBe('b-1');
    expect(req.secondaryBreedId).toBe('b-2');
  });
});

describe('image list normalisation on write', () => {
  const extraOf = (req: { extraJson?: string }): Record<string, unknown> =>
    JSON.parse(req.extraJson ?? '{}');

  it('packs the create body `images` into image_urls and never writes a bare `images` key', () => {
    const extra = extraOf(viewToCreateRequest({ name: 'Rex', images: ['/a.jpg', '/b.jpg'] }));
    expect(extra.image_urls).toEqual(['/a.jpg', '/b.jpg']);
    expect('images' in extra).toBe(false);
  });

  it('merges image_urls first, then images, deduped, on update', () => {
    const extra = extraOf(
      viewToUpdateRequest('pet-1', {
        image_urls: ['/a.jpg', '/b.jpg'],
        images: ['/b.jpg', '/c.jpg'],
      })
    );
    expect(extra.image_urls).toEqual(['/a.jpg', '/b.jpg', '/c.jpg']);
    expect('images' in extra).toBe(false);
  });

  it('leaves extra_json without any image key when the body has neither', () => {
    const extra = extraOf(viewToUpdateRequest('pet-1', { color: 'brown' }));
    expect('images' in extra).toBe(false);
    expect('image_urls' in extra).toBe(false);
  });
});

describe('viewToUpdateRequest', () => {
  it('carries a breed name and secondary breed name when supplied', () => {
    const req = viewToUpdateRequest('pet-1', { breed: 'Beagle', secondaryBreed: 'Pug' });
    expect(req.breedName).toBe('Beagle');
    expect(req.secondaryBreedName).toBe('Pug');
  });

  it('forwards a secondary_breed_id on update, which it used to drop', () => {
    expect(viewToUpdateRequest('pet-1', { secondary_breed_id: 'b-2' }).secondaryBreedId).toBe(
      'b-2'
    );
  });

  it('leaves the breed untouched when the body does not mention it', () => {
    const req = viewToUpdateRequest('pet-1', { name: 'Rexy' });
    expect(req.breedName).toBeUndefined();
    expect(req.secondaryBreedName).toBeUndefined();
  });

  it('sets only the supplied fields (partial)', () => {
    const req = viewToUpdateRequest('pet-1', { name: 'Rexy', featured: true });
    expect(req.petId).toBe('pet-1');
    expect(req.name).toBe('Rexy');
    expect(req.featured).toBe(true);
    // not supplied → left unset
    expect(req.size).toBeUndefined();
    expect(req.shortDescription).toBeUndefined();
  });

  it('packs unknown fields into extra_json and maps enum tokens when present', () => {
    const req = viewToUpdateRequest('pet-1', { size: 'small', medical_notes: 'none' });
    expect(req.size).toBe(PetsV1.PetSize.PET_SIZE_SMALL);
    expect(JSON.parse(req.extraJson ?? '{}')).toEqual({ medical_notes: 'none' });
  });
});

describe('per-pet application cap', () => {
  it('exposes the cap on the pet view when the service returned it', () => {
    expect(petToView(makePet({ maxOpenApplications: 5 })).max_open_applications).toBe(5);
  });

  it('omits the cap when the service left it unset (no cap, or a non-staff reader)', () => {
    expect(petToView(makePet())).not.toHaveProperty('max_open_applications');
  });

  it('forwards the cap on create and keeps it out of extra_json', () => {
    const req = viewToCreateRequest({ name: 'Rex', max_open_applications: 5 });
    expect(req.maxOpenApplications).toBe(5);
    expect(JSON.parse(req.extraJson)).not.toHaveProperty('max_open_applications');
  });

  it('leaves the cap unset on create when the body has none', () => {
    expect(viewToCreateRequest({ name: 'Rex' }).maxOpenApplications).toBeUndefined();
  });

  it('sets the cap on update, accepting the camelCase spelling too', () => {
    expect(viewToUpdateRequest('pet-1', { max_open_applications: 3 }).maxOpenApplications).toBe(3);
    const camel = viewToUpdateRequest('pet-1', { maxOpenApplications: 4 });
    expect(camel.maxOpenApplications).toBe(4);
    expect(JSON.parse(camel.extraJson ?? '{}')).not.toHaveProperty('maxOpenApplications');
  });

  it('turns an explicit null into a clear request, not a zero cap', () => {
    const req = viewToUpdateRequest('pet-1', { max_open_applications: null });
    expect(req.clearMaxOpenApplications).toBe(true);
    expect(req.maxOpenApplications).toBeUndefined();
    expect(JSON.parse(req.extraJson ?? '{}')).not.toHaveProperty('max_open_applications');
  });

  it('leaves the cap alone on update when the body does not mention it', () => {
    const req = viewToUpdateRequest('pet-1', { name: 'Rexy' });
    expect(req.maxOpenApplications).toBeUndefined();
    expect(req.clearMaxOpenApplications).toBeUndefined();
  });
});
