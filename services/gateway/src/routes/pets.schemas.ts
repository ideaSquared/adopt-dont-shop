// Zod schemas for the /api/v1/pets/* routes (pets.ts and pet-waitlist.ts).
//
// These are the request and response contracts the routes publish in
// /openapi.json, and from there the frontend's generated client types. Each
// route hands Fastify the JSON Schema form via route-schema.ts, so ajv and
// fast-json-stringify behave exactly as they did with the hand-written JSON.
//
// Two rules keep that true:
//   - A response schema is also the serialiser. fast-json-stringify drops any
//     property the schema does not declare and answers 500 when a `required`
//     one is missing, so only fields the handler always sets are required.
//   - Request schemas stay as permissive as before: no extra `required`, no
//     new type constraints, querystring values stay strings (the handlers parse
//     them). Create / update bodies are open (`looseObject`) because pickExtra
//     folds every unlisted key into extra_json.

import { z } from 'zod';

import { PetsV1 } from '@adopt-dont-shop/proto';

// --- Shared ----------------------------------------------------------------

export const PetIdParamsSchema = z.object({ id: z.string() });

export const PetBreedTypeParamsSchema = z.object({ type: z.string() });

// The envelope most pets routes use for a refusal they raise themselves.
export const PetErrorSchema = z.object({
  success: z.boolean().optional(),
  error: z.string().optional(),
});

// The bare `{ error }` the breeds and similar routes answer a 400 with.
export const BareErrorSchema = z.object({ error: z.string().optional() });

const PetImageSchema = z.object({
  url: z.string(),
  is_primary: z.boolean(),
  order_index: z.number(),
});

// The lowercase tokens petToView emits for a proto enum: each member name with
// the prefix stripped, minus UNSPECIFIED / UNRECOGNIZED (which petToView omits).
// Derived from the proto so the published enum cannot drift from the adapter.
const protoTokens = (protoEnum: Record<string, string | number>, prefix: string) =>
  Object.keys(protoEnum)
    .filter(key => key.startsWith(prefix) && key !== `${prefix}UNSPECIFIED`)
    .map(key => key.slice(prefix.length).toLowerCase());

const tokenEnum = (protoEnum: Record<string, string | number>, prefix: string) => {
  const [first, ...rest] = protoTokens(protoEnum, prefix);
  if (first === undefined) {
    throw new Error(`proto enum ${prefix}* has no members`);
  }
  return z.enum([first, ...rest]);
};

// The shape petToView() returns, after the serialiser has dropped the
// extra_json long tail it does not declare. pet_id, name, created_at and
// updated_at are always set (non-optional proto strings); everything else is
// pruned when absent.
const petViewShape = {
  pet_id: z.string(),
  name: z.string(),
  rescue_id: z.string().optional(),
  // ADS-1186: rescue name enriched onto list rows.
  rescue_name: z.string().optional(),
  // Lowercase proto enum tokens. The serialiser does not check `enum`, so
  // declaring the set only documents it.
  type: tokenEnum(PetsV1.PetType, 'PET_TYPE_').optional(),
  status: tokenEnum(PetsV1.PetStatus, 'PET_STATUS_').optional(),
  gender: tokenEnum(PetsV1.PetGender, 'PET_GENDER_').optional(),
  size: tokenEnum(PetsV1.PetSize, 'PET_SIZE_').optional(),
  age_group: tokenEnum(PetsV1.PetAgeGroup, 'PET_AGE_GROUP_').optional(),
  // Breed NAME the client renders; it rides in extra_json.breed.
  breed: z.string().optional(),
  short_description: z.string().optional(),
  long_description: z.string().optional(),
  age_years: z.number().optional(),
  age_months: z.number().optional(),
  color: z.string().optional(),
  archived: z.boolean().optional(),
  featured: z.boolean().optional(),
  priority_listing: z.boolean().optional(),
  special_needs: z.boolean().optional(),
  house_trained: z.boolean().optional(),
  adoption_fee: z.string().optional(),
  // Miles from the caller's location to the pet's rescue (search + detail).
  distance: z.number().optional(),
  temperament: z.array(z.string()).optional(),
  tags: z.array(z.string()).optional(),
  images: z.array(PetImageSchema).optional(),
  view_count: z.number().optional(),
  favorite_count: z.number().optional(),
  application_count: z.number().optional(),
  // Staff-only (the service omits it for other readers) and only when a cap is set.
  max_open_applications: z.int().optional(),
  available_since: z.string().optional(),
  adopted_date: z.string().optional(),
  // Proto strings, so always set.
  created_at: z.string(),
  updated_at: z.string(),
};

export const PetViewSchema = z.object(petViewShape);

// The image routes (ADS-1144) also echo the raw image_urls list.
export const PetViewWithImagesSchema = z.object({
  ...petViewShape,
  image_urls: z.array(z.string()).optional(),
});

const petEnvelope = <Data extends z.ZodType>(data: Data) =>
  z.object({ success: z.boolean(), data });

export const PetEnvelopeSchema = petEnvelope(PetViewSchema);

// --- GET /api/v1/pets ----------------------------------------------------------

export const ListPetsQuerySchema = z.object({
  cursor: z.string().optional(),
  limit: z.string().optional(),
  status: z.string().optional(),
  type: z.string().optional(),
  size: z.string().optional(),
  rescueId: z.string().optional(),
  featured: z.string().optional(),
  page: z.string().optional(),
  search: z.string().optional(),
  breed: z.string().optional(),
  gender: z.string().optional(),
  ageGroup: z.string().optional(),
  sortBy: z.string().optional(),
  sortOrder: z.string().optional(),
  // LEGACY: the caller's coordinates now arrive in the x-client-location
  // header; these are only read for stale clients. Used in memory only.
  lat: z.string().optional(),
  lng: z.string().optional(),
});

export const ListPetsResponseSchema = z.object({
  success: z.boolean(),
  data: z.array(PetViewSchema),
  pagination: z.object({
    page: z.number(),
    limit: z.number(),
    total: z.number(),
    totalPages: z.number(),
    hasNext: z.boolean(),
    hasPrev: z.boolean(),
  }),
});

// --- GET /api/v1/pets/stats ------------------------------------------------------

export const PetStatsQuerySchema = z.object({ rescueId: z.string().optional() });

// GetPetStatsResponse as proto-JSON (camelCase). Loose: the route has always
// passed the whole message through, so a field added to the proto still
// reaches the client before this list catches up.
export const PetStatsResponseSchema = petEnvelope(
  z.looseObject({
    total: z.number().optional(),
    available: z.number().optional(),
    pending: z.number().optional(),
    adopted: z.number().optional(),
    foster: z.number().optional(),
    medicalHold: z.number().optional(),
    behavioralHold: z.number().optional(),
    notAvailable: z.number().optional(),
    deceased: z.number().optional(),
    monthlyAdoptions: z.number().optional(),
    averageDaysToAdoption: z.number().optional(),
  })
);

// --- GET /api/v1/pets/facets -----------------------------------------------------

export const PetFacetsQuerySchema = z.object({
  status: z.string().optional(),
  type: z.string().optional(),
  size: z.string().optional(),
  rescueId: z.string().optional(),
});

export const PetFacetsResponseSchema = petEnvelope(
  z.object({
    facets: z.array(
      z.object({
        name: z.string(),
        values: z.array(z.object({ value: z.string(), count: z.number() })),
      })
    ),
  })
);

// --- GET /api/v1/pets/favorites/user -------------------------------------------

export const UserFavoritesResponseSchema = petEnvelope(
  z.object({
    pets: z.array(PetViewSchema),
    total: z.number(),
    page: z.number(),
    totalPages: z.number(),
  })
);

// --- GET /api/v1/pets/breeds[/:type] --------------------------------------------

export const BreedsResponseSchema = petEnvelope(z.array(z.string()));

// --- GET /api/v1/pets/:id/similar ------------------------------------------------

export const SimilarPetsQuerySchema = z.object({ limit: z.string().optional() });

export const PetListEnvelopeSchema = petEnvelope(z.array(PetViewSchema));

// --- POST /api/v1/pets/:id/view --------------------------------------------------

export const RecordPetViewResponseSchema = petEnvelope(z.object({ recorded: z.boolean() }));

// --- POST /api/v1/pets, PATCH /api/v1/pets/:id ----------------------------------

// Bounds (ENG-1406) on the fields the pets-view adapter reads.
const token = z.string().max(100);
const petName = z.string().max(200);
const shortDescription = z.string().max(500);
const longDescription = z.string().max(10_000);
const breedName = z.string().max(200);
const fee = z.string().max(32);
const feeInput = z.union([z.string().max(32), z.number()]);
const tokenList = z.array(z.string().max(100)).max(50);
// Per-pet application cap: a positive integer. PATCH also takes null to remove it.
const applicationCap = z.int().min(1);

// Alias keys the pets-view adapter also reads. Without bounds on them an
// over-cap value sent under the camelCase / fallback spelling skips the caps.
const petAliasShape = {
  shortDescription: shortDescription.optional(),
  longDescription: longDescription.optional(),
  ageGroup: token.optional(),
  breed_id: token.optional(),
  breedId: token.optional(),
  secondary_breed_id: token.optional(),
  secondaryBreedId: token.optional(),
  breed: breedName.optional(),
  secondary_breed: breedName.optional(),
  secondaryBreed: breedName.optional(),
  adoptionFee: feeInput.optional(),
  adoption_fee_minor: feeInput.optional(),
  adoption_fee_currency: token.optional(),
  maxOpenApplications: applicationCap.nullable().optional(),
};

const petWritableShape = {
  name: petName.optional(),
  status: token.optional(),
  gender: token.optional(),
  size: token.optional(),
  age_group: token.optional(),
  short_description: shortDescription.optional(),
  long_description: longDescription.optional(),
  age_years: z.number().optional(),
  age_months: z.number().optional(),
  adoption_fee: fee.optional(),
  special_needs: z.boolean().optional(),
  house_trained: z.boolean().optional(),
  featured: z.boolean().optional(),
  priority_listing: z.boolean().optional(),
  temperament: tokenList.optional(),
  tags: tokenList.optional(),
};

export const CreatePetBodySchema = z.looseObject({
  ...petWritableShape,
  rescue_id: token.optional(),
  type: token.optional(),
  max_open_applications: applicationCap.optional(),
  ...petAliasShape,
  rescueId: token.optional(),
});

export const UpdatePetBodySchema = z.looseObject({
  ...petWritableShape,
  max_open_applications: applicationCap.nullable().optional(),
  ...petAliasShape,
});

// --- POST /api/v1/pets/:id/status ------------------------------------------------

export const UpdatePetStatusBodySchema = z.object({
  toStatus: z.string(),
  reason: z.string().optional(),
});

// --- DELETE /api/v1/pets/:id -----------------------------------------------------

// The pets service enforces the same cap.
const PET_DELETION_REASON_MAX_LENGTH = 500;

// The optional body, as published in the OpenAPI spec.
export const DeletePetBodySchema = z.object({
  reason: z
    .string()
    .optional()
    .describe(
      `Why the pet was deleted. Trimmed; a blank reason is no reason; at most ${PET_DELETION_REASON_MAX_LENGTH} characters after trimming.`
    ),
});

// What the route accepts: no body at all, or the body with the reason trimmed
// and at most PET_DELETION_REASON_MAX_LENGTH characters.
export const DeletePetReasonSchema = z
  .object({
    reason: z
      .string()
      .trim()
      .max(
        PET_DELETION_REASON_MAX_LENGTH,
        `reason must be at most ${PET_DELETION_REASON_MAX_LENGTH} characters`
      )
      .optional(),
  })
  .nullish();
export type DeletePetReason = z.infer<typeof DeletePetReasonSchema>;

export const DeletePetResponseSchema = z.object({ success: z.boolean() });

// --- /api/v1/pets/:id/images ---------------------------------------------------

export const AddPetImagesBodySchema = z.object({
  images: z.array(z.string()).optional(),
  urls: z.array(z.string()).optional(),
  url: z.string().optional(),
});

export const RemovePetImageQuerySchema = z.object({
  imageUrl: z.string().optional(),
  url: z.string().optional(),
});

export const PetImagesResponseSchema = petEnvelope(PetViewWithImagesSchema);

// --- POST /api/v1/pets/bulk-update -----------------------------------------------

// ADS-1323: petIds fans out one gRPC call per id, so the list is capped.
export const MAX_BULK_PET_IDS = 100;

export const BULK_PET_OPERATIONS = ['update_status', 'archive', 'feature', 'delete'] as const;

export const BulkUpdatePetsBodySchema = z.object({
  petIds: z.array(z.string()).max(MAX_BULK_PET_IDS),
  operation: z.enum(BULK_PET_OPERATIONS),
  data: z
    .object({
      status: z.string().optional(),
      // 'feature' only: false unfeatures. Defaults to true.
      featured: z.boolean().optional(),
    })
    .optional(),
  reason: z.string().optional(),
});

export const BulkUpdatePetsResponseSchema = z.object({
  success: z.boolean(),
  message: z.string(),
  data: z.object({
    successCount: z.number(),
    failedCount: z.number(),
    errors: z.array(z.object({ petId: z.string(), error: z.string() })),
  }),
});

// --- Favourites --------------------------------------------------------------------

export const FavoriteStatusResponseSchema = petEnvelope(z.object({ isFavorite: z.boolean() }));

export const AddFavoriteResponseSchema = petEnvelope(z.object({ favorited: z.boolean() }));

export const RemoveFavoriteResponseSchema = petEnvelope(z.object({ removed: z.boolean() }));

// --- Waitlist and application capacity (pet-waitlist.ts) ----------------------------

export const WaitlistPetParamsSchema = z.object({ id: z.string().min(1).max(100) });

export const ApplicationCapacityResponseSchema = z.object({ applications_paused: z.boolean() });

const waitlistEntryShape = {
  entry_id: z.string(),
  pet_id: z.string(),
  status: z.string(),
  created_at: z.string(),
  invited_at: z.string().nullable(),
  invite_expires_at: z.string().nullable(),
};

const WaitlistEntrySchema = z.object(waitlistEntryShape);

// The join route has always declared `entry` as a non-null object, so a null
// entry serialises as `{}`. Kept as-is (every entry field optional, so that
// `{}` still serialises): this change does not alter what the route sends.
export const JoinWaitlistResponseSchema = z.object({
  entry: WaitlistEntrySchema.partial(),
  position: z.int(),
});

export const MyWaitlistPositionResponseSchema = z.object({
  entry: WaitlistEntrySchema.nullable(),
  position: z.int(),
});

export const StaffWaitlistResponseSchema = z.object({
  entries: z.array(z.object({ ...waitlistEntryShape, user_id: z.string() })),
  open_application_count: z.int(),
  max_open_applications: z.int().nullable(),
  waitlist_length: z.int(),
});
