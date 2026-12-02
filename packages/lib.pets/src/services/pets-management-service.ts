import {
  ApiService,
  ApiResponse,
  createGatewayClient,
  type GatewayClient,
} from '@adopt-dont-shop/lib.api';
import { Pet, PetCreateData, PetUpdateData, PetStatus, PetsServiceConfig } from '../types';
import { PETS_ENDPOINTS, PETS_PATHS } from '../constants/endpoints';

// Mirrors the return shape of the pets service's bulk-update endpoint
// (services/pets/). `errors` is a list of per-pet failures so the UI can
// show partial-success summaries.
export type BulkPetOperationResult = {
  successCount: number;
  failedCount: number;
  errors: { petId: string; error: string }[];
};

// The gateway's 2xx envelopes declare no `message` (a refusal arrives as an
// ApiError), but a body that says `success: false` may still carry one.
const messageOf = (response: object): string | undefined =>
  'message' in response && typeof response.message === 'string' ? response.message : undefined;

/**
 * Pet Management Service
 *
 * Provides CRUD operations for rescue staff to manage their pets
 * including creation, updates, status changes, and image management.
 *
 * Features:
 * - Full CRUD operations for pets
 * - Image upload / removal
 * - Status updates and tracking
 * - Bulk status update + bulk archive
 * - Per-rescue pet statistics
 */
export class PetManagementService {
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
   * Create a new pet
   */
  async createPet(petData: PetCreateData): Promise<Pet> {
    try {
      const transformedData = this.transformPetDataForAPI(petData);

      const response = await this.gateway.post(PETS_PATHS.PETS, { body: transformedData });

      if (response.success && response.data) {
        return response.data;
      } else {
        throw new Error(messageOf(response) || 'Failed to create pet');
      }
    } catch (error) {
      if (this.config.debug) {
        console.error('Failed to create pet:', error);
      }
      throw error;
    }
  }

  /**
   * Update an existing pet
   */
  async updatePet(petId: string, petData: PetUpdateData): Promise<Pet> {
    try {
      const response = await this.gateway.patch(PETS_PATHS.PET_BY_ID, {
        path: { id: petId },
        body: this.transformPetDataForAPI(petData),
      });

      if (response.success && response.data) {
        return response.data;
      } else {
        throw new Error(messageOf(response) || 'Failed to update pet');
      }
    } catch (error) {
      if (this.config.debug) {
        console.error('Failed to update pet:', error);
      }
      throw error;
    }
  }

  /**
   * Delete a pet (soft delete)
   *
   * Not on the typed gateway client: DELETE /api/v1/pets/{id} takes no body
   * and answers `{ success }` with no `data`, so the `reason` sent here is
   * ignored and the `data` read below is never set. Moving it would change
   * what this method does, so it stays on ApiService until that is settled.
   */
  async deletePet(petId: string, reason?: string): Promise<{ success: boolean; message: string }> {
    try {
      const response = await this.apiService.delete<
        ApiResponse<{ success: boolean; message: string }>
      >(PETS_ENDPOINTS.PET_BY_ID(petId), { reason });

      if (response.success && response.data) {
        return response.data;
      } else {
        throw new Error(response.message || 'Failed to delete pet');
      }
    } catch (error) {
      if (this.config.debug) {
        console.error('Failed to delete pet:', error);
      }
      throw error;
    }
  }

  /**
   * Update pet status
   */
  async updatePetStatus(petId: string, status: PetStatus, notes?: string): Promise<Pet> {
    try {
      const response = await this.gateway.post(PETS_PATHS.PET_STATUS, {
        path: { id: petId },
        body: { toStatus: status, reason: notes },
      });

      if (response.success && response.data) {
        return response.data;
      } else {
        throw new Error(messageOf(response) || 'Failed to update pet status');
      }
    } catch (error) {
      if (this.config.debug) {
        console.error('Failed to update pet status:', error);
      }
      throw error;
    }
  }

  /**
   * Upload pet images
   */
  async uploadPetImages(petId: string, images: string[]): Promise<Pet> {
    try {
      const response = await this.gateway.post(PETS_PATHS.PET_IMAGES, {
        path: { id: petId },
        body: { images },
      });

      if (response.success && response.data) {
        return response.data;
      } else {
        throw new Error(messageOf(response) || 'Failed to upload pet images');
      }
    } catch (error) {
      if (this.config.debug) {
        console.error('Failed to upload pet images:', error);
      }
      throw error;
    }
  }

  /**
   * Remove pet image
   */
  async removePetImage(petId: string, imageUrl: string): Promise<Pet> {
    try {
      const response = await this.gateway.delete(PETS_PATHS.PET_IMAGES, {
        path: { id: petId },
        query: { imageUrl },
      });

      if (response.success && response.data) {
        return response.data;
      } else {
        throw new Error(messageOf(response) || 'Failed to remove pet image');
      }
    } catch (error) {
      if (this.config.debug) {
        console.error('Failed to remove pet image:', error);
      }
      throw error;
    }
  }

  /**
   * Get pets for the current user's rescue (automatically filtered by backend)
   */
  async getMyRescuePets(
    filters: {
      page?: number;
      limit?: number;
      status?: PetStatus;
      search?: string;
      type?: string;
      size?: string;
      breed?: string;
      ageGroup?: string;
      gender?: string;
      sortBy?: string;
      sortOrder?: 'ASC' | 'DESC';
    } = {}
  ): Promise<{
    pets: Pet[];
    pagination: {
      page: number;
      limit: number;
      total: number;
      totalPages: number;
      hasNext: boolean;
      hasPrev: boolean;
    };
  }> {
    try {
      // GET /api/v1/pets scopes rescue staff to their own rescue server-side
      // from the authenticated principal (no rescueId needed). Page/search/
      // breed/age/gender/sort filters are all honoured by the gateway.
      const params = {
        ...filters,
      };

      const response = await this.gateway.get(PETS_PATHS.PETS, { query: params });

      if (response.success && response.data && response.pagination) {
        return {
          pets: response.data,
          pagination: {
            page: response.pagination.page || 1,
            limit: filters.limit || 12,
            total: response.pagination.total || 0,
            totalPages: response.pagination.totalPages || 1,
            hasNext: response.pagination.hasNext || false,
            hasPrev: response.pagination.hasPrev || false,
          },
        };
      } else {
        throw new Error('Invalid API response structure');
      }
    } catch (error) {
      if (this.config.debug) {
        console.error('Failed to fetch my rescue pets:', error);
      }
      throw error;
    }
  }

  /**
   * Get pets by rescue ID (for rescue staff)
   */
  async getRescuePets(
    rescueId: string,
    filters: {
      page?: number;
      limit?: number;
      status?: PetStatus;
      search?: string;
      sortBy?: string;
      sortOrder?: 'ASC' | 'DESC';
    } = {}
  ): Promise<{
    pets: Pet[];
    pagination: {
      page: number;
      limit: number;
      total: number;
      totalPages: number;
      hasNext: boolean;
      hasPrev: boolean;
    };
  }> {
    try {
      const params = {
        rescueId,
        ...filters,
      };

      const response = await this.gateway.get(PETS_PATHS.PETS, { query: params });

      if (response.success && response.data && response.pagination) {
        return {
          pets: response.data,
          pagination: {
            page: response.pagination.page || 1,
            limit: filters.limit || 12,
            total: response.pagination.total || 0,
            totalPages: response.pagination.totalPages || 1,
            hasNext: response.pagination.hasNext || false,
            hasPrev: response.pagination.hasPrev || false,
          },
        };
      } else {
        throw new Error('Invalid API response structure');
      }
    } catch (error) {
      if (this.config.debug) {
        console.error('Failed to fetch rescue pets:', error);
      }
      throw error;
    }
  }

  /**
   * Bulk update pet statuses
   *
   * Posts to the backend's canonical `/pets/bulk-update` endpoint with
   * operation `update_status`. The endpoint is plan-gated
   * (`bulk_operations`); a 403 here means the rescue's plan doesn't allow
   * bulk ops — surface that to the user verbatim.
   */
  async bulkUpdatePetStatus(
    petIds: string[],
    status: PetStatus,
    reason?: string
  ): Promise<BulkPetOperationResult> {
    try {
      const response = await this.gateway.post(PETS_PATHS.BULK_UPDATE, {
        body: {
          petIds,
          operation: 'update_status',
          data: { status },
          reason,
        },
      });

      if (response.success && response.data) {
        return response.data;
      } else {
        throw new Error(messageOf(response) || 'Failed to bulk update pet status');
      }
    } catch (error) {
      if (this.config.debug) {
        console.error('Failed to bulk update pet status:', error);
      }
      throw error;
    }
  }

  /**
   * Bulk archive pets.
   *
   * Same endpoint as bulkUpdatePetStatus with operation `archive`. Pets
   * stay in the database (soft state); they're hidden from public search
   * and the default rescue listing.
   */
  async bulkArchivePets(petIds: string[], reason?: string): Promise<BulkPetOperationResult> {
    try {
      const response = await this.gateway.post(PETS_PATHS.BULK_UPDATE, {
        body: {
          petIds,
          operation: 'archive',
          reason,
        },
      });

      if (response.success && response.data) {
        return response.data;
      } else {
        throw new Error(messageOf(response) || 'Failed to bulk archive pets');
      }
    } catch (error) {
      if (this.config.debug) {
        console.error('Failed to bulk archive pets:', error);
      }
      throw error;
    }
  }

  /**
   * Get pet statistics for rescue dashboard
   *
   * Not on the typed gateway client: GET /api/v1/pets/stats sends the proto
   * counts (total, available, pending, adopted, foster, medicalHold, …), not the
   * onHold / byType / byStatus / avgTimeToAdoption shape declared here. Moving
   * it would force that mismatch to be resolved, so it stays on ApiService.
   */
  async getPetStatistics(rescueId: string): Promise<{
    total: number;
    available: number;
    pending: number;
    adopted: number;
    onHold: number;
    byType: { [key: string]: number };
    byStatus: { [key: string]: number };
    avgTimeToAdoption: number;
  }> {
    try {
      const response = await this.apiService.get<
        ApiResponse<{
          total: number;
          available: number;
          pending: number;
          adopted: number;
          onHold: number;
          byType: { [key: string]: number };
          byStatus: { [key: string]: number };
          avgTimeToAdoption: number;
        }>
      >(PETS_ENDPOINTS.PET_STATISTICS, { rescueId });

      if (response.success && response.data) {
        return response.data;
      } else {
        throw new Error(response.message || 'Failed to fetch pet statistics');
      }
    } catch (error) {
      if (this.config.debug) {
        console.error('Failed to fetch pet statistics:', error);
      }
      throw error;
    }
  }

  /**
   * Transform pet data from frontend format to backend API format
   */
  private transformPetDataForAPI(petData: PetCreateData | PetUpdateData): Record<string, unknown> {
    const transformed: Record<string, unknown> = { ...petData };

    // Transform camelCase to snake_case for backend
    const fieldMapping: { [key: string]: string } = {
      ageGroup: 'age_group',
      energyLevel: 'energy_level',
      shortDescription: 'short_description',
      longDescription: 'long_description',
      adoptionFee: 'adoption_fee',
      goodWithChildren: 'good_with_children',
      goodWithCats: 'good_with_cats',
      goodWithDogs: 'good_with_dogs',
      goodWithSmallAnimals: 'good_with_small_animals',
      houseTrained: 'house_trained',
      specialNeeds: 'special_needs',
      spayNeuterStatus: 'spay_neuter_status',
      vaccinationStatus: 'vaccination_status',
      ageYears: 'age_years',
      ageMonths: 'age_months',
    };

    Object.entries(fieldMapping).forEach(([frontendKey, backendKey]) => {
      if (transformed[frontendKey] !== undefined) {
        transformed[backendKey] = transformed[frontendKey];
        delete transformed[frontendKey];
      }
    });

    // Remove rescueId as it's automatically determined by the backend from the authenticated user
    delete transformed.rescueId;

    return transformed;
  }
}

// Create and export singleton instance
export const petManagementService = new PetManagementService();
