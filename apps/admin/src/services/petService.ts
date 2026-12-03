import {
  createGatewayClient,
  type GatewayPaths,
  type GatewayResponse,
} from '@adopt-dont-shop/lib.api';
import { apiService } from './libraryServices';

// Typed over this app's shared apiService, so cookies, CSRF and ApiError
// behave exactly as a direct apiService call does.
const gateway = createGatewayClient(apiService);

// The gateway serves the snake_case pet view (pet_id / rescue_id, lowercase
// enum tokens); the list route also enriches each row with rescue_name
// (ADS-1186). These are those wire shapes, as the gateway publishes them.
type PetsListResponse = GatewayResponse<'/api/v1/pets', 'get'>;
type BackendPet = PetsListResponse['data'][number];
type BulkUpdateBody = NonNullable<
  NonNullable<GatewayPaths['/api/v1/pets/bulk-update']['post']>['requestBody']
>['content']['application/json'];

export type PetStatus = NonNullable<BackendPet['status']>;

export type AdminPet = {
  petId: string;
  name: string;
  type: string;
  breed: string;
  status: PetStatus;
  rescueId: string;
  rescueName?: string;
  archived: boolean;
  featured: boolean;
  createdAt: string;
  updatedAt: string;
};

export type PetFilters = {
  search?: string;
  status?: PetStatus;
  type?: string;
  rescueId?: string;
  page?: number;
  limit?: number;
};

export type BulkPetOperation = 'update_status' | 'archive' | 'feature' | 'delete';

export type BulkPetResult = {
  successCount: number;
  failedCount: number;
  errors: Array<{ petId: string; error: string }>;
};

// Map the snake_case pet view onto the camelCase AdminPet the admin UI reads.
// rescueName comes from the list route's rescue_name enrichment (ADS-1186);
// it stays undefined when the row wasn't enriched.
const toAdminPet = (p: BackendPet): AdminPet => ({
  petId: p.pet_id,
  name: p.name,
  type: p.type ?? '',
  breed: p.breed ?? '',
  status: p.status ?? 'not_available',
  rescueId: p.rescue_id ?? '',
  rescueName: p.rescue_name,
  archived: p.archived ?? false,
  featured: p.featured ?? false,
  createdAt: p.created_at,
  updatedAt: p.updated_at,
});

class PetService {
  async getAll(filters: PetFilters = {}): Promise<{
    data: AdminPet[];
    pagination: PetsListResponse['pagination'];
  }> {
    const params: Record<string, string> = {};
    if (filters.search) {
      params.search = filters.search;
    }
    if (filters.status) {
      params.status = filters.status;
    }
    if (filters.rescueId) {
      params.rescueId = filters.rescueId;
    }
    if (filters.type) {
      params.type = filters.type;
    }
    if (filters.page) {
      params.page = String(filters.page);
    }
    const limit = filters.limit ?? 20;
    params.limit = String(limit);

    const response = await gateway.get('/api/v1/pets', { query: params });
    return { data: response.data.map(toAdminPet), pagination: response.pagination };
  }

  async getById(petId: string): Promise<AdminPet> {
    const response = await gateway.get('/api/v1/pets/{id}', { path: { id: petId } });
    return toAdminPet(response.data);
  }

  async bulkUpdate(
    petIds: string[],
    operation: BulkPetOperation,
    data?: BulkUpdateBody['data'],
    reason?: string
  ): Promise<BulkPetResult> {
    const response = await gateway.post('/api/v1/pets/bulk-update', {
      body: { petIds, operation, data, reason },
    });

    if (!response.success) {
      throw new Error(response.message || 'Failed to bulk update pets');
    }

    return response.data;
  }
}

export const petService = new PetService();
