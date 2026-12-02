import { z } from 'zod';
import {
  ApiService,
  ApiResponse,
  createGatewayClient,
  type GatewayClient,
} from '@adopt-dont-shop/lib.api';
import { Pet, PetSearchFilters, PaginatedResponse, PetsServiceConfig } from '../types';
import { PetSchema, PetStatisticsSchema, type PetStatistics } from '../schemas';
import { PETS_ENDPOINTS, PETS_PATHS } from '../constants/endpoints';
import { clientLocationOptions } from '../client-location';

const camelToSnake = (key: string): string => key.replace(/([A-Z])/g, (m) => `_${m.toLowerCase()}`);

/**
 * Strict camelCase → snake_case rename + Zod validation for an inbound
 * pet payload. Two pre-processing steps before `PetSchema.parse`:
 *
 *   1. Drop entries whose value is `null` — Sequelize emits `null` for
 *      every `allowNull: true` column on the model (location, breed,
 *      adoption_fee, …) but `.optional()` in Zod v3 only accepts
 *      `undefined`, so a null would otherwise blow up the parse and the
 *      caller would see `searchPets` reject the whole list. Stripping
 *      nulls turns each absent column back into the schema's "field
 *      omitted" branch.
 *
 *   2. Rename keys to snake_case so the rest of the codebase can keep
 *      its `pet.pet_id` / `pet.age_years` shape regardless of which
 *      casing the API chose.
 */
const normalisePet = (raw: unknown): Pet => {
  const rawRecord = z.record(z.string(), z.unknown()).parse(raw);
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(rawRecord)) {
    if (value === null) {
      continue;
    }
    result[camelToSnake(key)] = value;
  }
  return PetSchema.parse(result);
};

/**
 * Pet Service
 *
 * Provides pet browsing, search, filtering, and favorites management
 * capabilities. Handles data transformation between frontend and backend formats.
 *
 * Features:
 * - Advanced search with 15+ filter types
 * - Pet data transformation (snake_case ↔ camelCase)
 * - PostGIS location handling
 * - Favorites management via the backend API (no client-side cache)
 * - Pet reporting functionality
 * - Statistics and analytics
 */
export class PetsService {
  private apiService: ApiService;
  // Typed over the same ApiService instance, so config changes apply to both.
  private gateway: GatewayClient;
  private config: PetsServiceConfig;

  constructor(apiService?: ApiService, config: PetsServiceConfig = {}) {
    this.apiService = apiService || new ApiService();
    this.gateway = createGatewayClient(this.apiService);
    this.config = {
      debug: false,
      ...config,
    };
  }

  /**
   * Update service configuration
   */
  updateConfig(config: Partial<PetsServiceConfig>): void {
    this.config = { ...this.config, ...config };
    if (config.apiUrl) {
      this.apiService.updateConfig({ apiUrl: config.apiUrl });
    }
  }

  /**
   * Search pets with filters and pagination
   */
  async searchPets(filters: PetSearchFilters = {}): Promise<PaginatedResponse<Pet>> {
    // Map frontend filter format to backend API format
    const apiFilters: Record<string, string | number | boolean | undefined> = {};

    // Only include non-empty primitive values (objects like age are handled separately below)
    Object.entries(filters).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '' && typeof value !== 'object') {
        apiFilters[key] = value as string | number | boolean;
      }
    });

    // Map age range to backend format
    if (filters.age?.min !== undefined) {
      apiFilters.ageMin = filters.age.min;
      delete apiFilters.age;
    }
    if (filters.age?.max !== undefined) {
      apiFilters.ageMax = filters.age.max;
      delete apiFilters.age;
    }

    // Map sort order to backend format (uppercase)
    if (filters.sortOrder) {
      apiFilters.sortOrder = filters.sortOrder.toUpperCase();
    }

    // Map sortBy field names to backend camelCase format
    if (filters.sortBy) {
      const sortByMapping: Record<string, string> = {
        createdAt: 'createdAt',
        created_at: 'createdAt',
        adoptionFee: 'adoptionFeeMinor',
        adoption_fee: 'adoptionFeeMinor',
        age: 'ageYears',
        age_years: 'ageYears',
        name: 'name',
        distance: 'distance',
      };
      apiFilters.sortBy = sortByMapping[filters.sortBy] || filters.sortBy;
    }

    // The caller's coordinates go in a request header, not the query string
    // (URLs are logged; see client-location.ts).
    delete apiFilters.latitude;
    delete apiFilters.longitude;
    const locationOptions = clientLocationOptions(filters);

    // Map filter field names to backend format
    if (filters.ageGroup) {
      apiFilters.age_group = filters.ageGroup;
      delete apiFilters.ageGroup;
    }

    // Use 'search' parameter for general text search instead of 'breed'
    if (filters.breed && !filters.search) {
      apiFilters.search = filters.breed;
      delete apiFilters.breed;
    }

    try {
      type SearchResponse = {
        success: boolean;
        data: unknown[];
        pagination: {
          page: number;
          total: number;
          totalPages: number;
          hasNext: boolean;
          hasPrev: boolean;
        };
      };
      const response = locationOptions
        ? await this.apiService.get<SearchResponse>(
            PETS_ENDPOINTS.PETS,
            apiFilters,
            locationOptions
          )
        : await this.apiService.get<SearchResponse>(PETS_ENDPOINTS.PETS, apiFilters);

      // Transform according to the actual API response structure
      if (response.success && response.data && response.pagination) {
        return {
          data: response.data.map((p) => normalisePet(p)),
          pagination: {
            page: response.pagination.page || 1,
            limit: typeof apiFilters.limit === 'number' ? apiFilters.limit : 12,
            total: response.pagination.total || 0,
            totalPages: response.pagination.totalPages || 1,
            hasNext: response.pagination.hasNext || false,
            hasPrev: response.pagination.hasPrev || false,
          },
        };
      } else {
        if (this.config.debug) {
          console.error('Unexpected API response structure:', response);
        }
        return {
          data: [],
          pagination: {
            page: 1,
            limit: 12,
            total: 0,
            totalPages: 1,
            hasNext: false,
            hasPrev: false,
          },
        };
      }
    } catch (error) {
      if (this.config.debug) {
        console.error('Pet search failed:', error);
      }
      throw error;
    }
  }

  /**
   * Get a single pet by ID. Pass the caller's coordinates to have the pet's
   * `distance` (miles to its rescue) filled in; they are sent as lat/lng query
   * params and used server-side for this one request only.
   */
  async getPetById(id: string, location?: { latitude: number; longitude: number }): Promise<Pet> {
    try {
      const url = PETS_ENDPOINTS.PET_BY_ID(id);
      const locationOptions = clientLocationOptions(location);
      const response = await (locationOptions
        ? this.apiService.get<ApiResponse<unknown>>(url, undefined, locationOptions)
        : this.apiService.get<ApiResponse<unknown>>(url));

      if (response.success && response.data) {
        return normalisePet(response.data);
      } else {
        throw new Error('Invalid API response structure');
      }
    } catch (error) {
      if (this.config.debug) {
        console.error('Failed to fetch pet:', error);
      }
      throw error;
    }
  }

  /**
   * Get featured pets for home page
   */
  async getFeaturedPets(limit: number = 12): Promise<Pet[]> {
    try {
      const response = await this.apiService.get<ApiResponse<unknown[]>>(PETS_ENDPOINTS.PETS, {
        limit,
        featured: true,
      });
      return (response.data || []).map((p) => normalisePet(p));
    } catch (error) {
      if (this.config.debug) {
        console.error('Failed to fetch featured pets:', error);
      }
      throw error;
    }
  }

  /**
   * Get recent pets
   *
   * ADS-1327: there is no dedicated /pets/recent route — this used to call
   * one that 404s. "Recent" is just the default sort (created_at DESC) on
   * the main list endpoint.
   */
  async getRecentPets(limit: number = 12): Promise<Pet[]> {
    try {
      const response = await this.apiService.get<ApiResponse<unknown[]>>(PETS_ENDPOINTS.PETS, {
        limit,
        sortBy: 'created_at',
        sortOrder: 'desc',
      });
      return (response.data || []).map((p) => normalisePet(p));
    } catch (error) {
      if (this.config.debug) {
        console.error('Failed to fetch recent pets:', error);
      }
      throw error;
    }
  }

  /**
   * Get pets by rescue organization
   */
  async getPetsByRescue(
    rescueId: string,
    page: number = 1,
    limit: number = 20
  ): Promise<PaginatedResponse<Pet>> {
    try {
      const response = await this.apiService.get<{
        success: boolean;
        data: unknown[];
        pagination: {
          page: number;
          total: number;
          totalPages: number;
          hasNext: boolean;
          hasPrev: boolean;
        };
      }>(PETS_ENDPOINTS.PETS, {
        rescueId,
        page,
        limit,
      });

      return {
        data: (response.data || []).map((p) => normalisePet(p)),
        pagination: {
          page: response.pagination?.page || page,
          limit,
          total: response.pagination?.total || 0,
          totalPages: response.pagination?.totalPages || 1,
          hasNext: response.pagination?.hasNext || false,
          hasPrev: response.pagination?.hasPrev || false,
        },
      };
    } catch (error) {
      if (this.config.debug) {
        console.error('Failed to fetch pets for rescue', rescueId, error);
      }
      throw error;
    }
  }

  /**
   * Get pet breeds by type
   */
  async getPetBreeds(type?: string): Promise<string[]> {
    try {
      const endpoint = type ? PETS_ENDPOINTS.PET_BREEDS_BY_TYPE(type) : PETS_ENDPOINTS.PET_BREEDS;
      const response = await this.apiService.get<ApiResponse<string[]>>(endpoint);
      return response.data || [];
    } catch (error) {
      if (this.config.debug) {
        console.error(`Failed to fetch breeds for type ${type}:`, error);
      }
      throw error;
    }
  }

  /**
   * Add pet to favorites (requires authentication)
   */
  async addToFavorites(petId: string): Promise<void> {
    await this.apiService.post(PETS_ENDPOINTS.ADD_TO_FAVORITES(petId));
  }

  /**
   * Report that the user opened this pet's detail page (requires
   * authentication). Call only for a genuine detail-page view — plain
   * pet lookups must not count.
   */
  async recordView(petId: string): Promise<void> {
    await this.apiService.post(PETS_ENDPOINTS.RECORD_VIEW(petId));
  }

  /**
   * Remove pet from favorites (requires authentication)
   */
  async removeFromFavorites(petId: string): Promise<void> {
    await this.apiService.delete(PETS_ENDPOINTS.REMOVE_FROM_FAVORITES(petId));
  }

  /**
   * Get user's favorite pets (requires authentication)
   */
  async getFavorites(): Promise<Pet[]> {
    try {
      const response = await this.apiService.get<
        ApiResponse<{
          pets: unknown[];
          total: number;
          page: number;
          totalPages: number;
        }>
      >(PETS_ENDPOINTS.USER_FAVORITES);

      const rawPets = response.data?.pets || [];
      return rawPets.map((pet): Pet => {
        const rawRecord = z.record(z.string(), z.unknown()).parse(pet);
        const normalised = normalisePet(rawRecord);
        const rescue = rawRecord['Rescue'];
        if (rescue && typeof rescue === 'object' && rescue !== null) {
          const r = rescue as Record<string, unknown>;
          return {
            ...normalised,
            rescue: {
              name: typeof r['name'] === 'string' ? r['name'] : '',
              location:
                typeof r['city'] === 'string' && typeof r['state'] === 'string'
                  ? `${r['city']}, ${r['state']}`
                  : undefined,
            },
          };
        }
        return normalised;
      });
    } catch (error) {
      if (this.config.debug) {
        console.error('Failed to fetch favorites:', error);
      }
      throw error;
    }
  }

  /**
   * Check if pet is in user's favorites (requires authentication)
   */
  async isFavorite(petId: string): Promise<boolean> {
    try {
      const result = await this.apiService.get<ApiResponse<{ isFavorite: boolean }>>(
        PETS_ENDPOINTS.FAVORITE_STATUS(petId)
      );
      return result.data?.isFavorite || false;
    } catch (error) {
      // Return false on error (likely not authenticated)
      return false;
    }
  }

  /**
   * Get similar pets
   */
  async getSimilarPets(petId: string, limit: number = 6): Promise<Pet[]> {
    try {
      const response = await this.apiService.get<ApiResponse<unknown[]>>(
        PETS_ENDPOINTS.SIMILAR_PETS(petId),
        { limit }
      );
      return (response.data || []).map((p) => normalisePet(p));
    } catch (error) {
      if (this.config.debug) {
        console.error(`Failed to fetch similar pets for ${petId}:`, error);
      }
      throw error;
    }
  }

  /**
   * Report a pet
   */
  async reportPet(
    petId: string,
    reason: string,
    description?: string
  ): Promise<{ reportId: string; message: string }> {
    try {
      const response = await this.apiService.post<
        ApiResponse<{ reportId: string; message: string }>
      >(PETS_ENDPOINTS.REPORT_PET(petId), {
        reason,
        description,
      });
      return response.data || { reportId: '', message: 'Report submitted successfully' };
    } catch (error) {
      if (this.config.debug) {
        console.error(`Failed to report pet ${petId}:`, error);
      }
      throw error;
    }
  }

  /**
   * Get per-status pet counts: the caller's own rescue for rescue staff,
   * platform-wide for admins (the pets service picks the scope)
   */
  async getPetStats(): Promise<PetStatistics> {
    try {
      const response = await this.gateway.get(PETS_PATHS.PET_STATISTICS);
      return PetStatisticsSchema.parse(response.data);
    } catch (error) {
      if (this.config.debug) {
        console.error('Failed to fetch pet statistics:', error);
      }
      throw error;
    }
  }
}

// Create and export singleton instance
export const petsService = new PetsService();
