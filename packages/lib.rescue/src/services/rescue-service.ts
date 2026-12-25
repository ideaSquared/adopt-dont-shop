import { ApiService } from '@adopt-dont-shop/lib.api';
import {
  Rescue,
  RescueAPIResponse,
  RescueSearchFilters,
  PaginatedResponse,
  Pet,
  RescueServiceConfig,
  AdoptionPolicy,
} from '../types';
import {
  RescueAPIResponseSchema,
  AdoptionPolicySchema,
  FeaturedRescuesResponseSchema,
  AdoptionPolicyResponseSchema,
  EmbedSettingsSchema,
  type EmbedSettings,
  type EmbedSettingsUpdate,
} from '../schemas';
import {
  AgreementSettingsSchema,
  AgreementTemplateVersionSchema,
  AgreementTemplateVersionSummarySchema,
  type AgreementSettings,
  type AgreementTemplateForm,
  type AgreementTemplateVersion,
  type AgreementTemplateVersionSummary,
} from '../adoption-agreement';

/**
 * Transform rescue data from API format to frontend format
 */
const transformRescueFromAPI = (rescue: RescueAPIResponse): Rescue => {
  const adoptionPoliciesRaw = rescue.settings?.adoptionPolicies;
  const adoptionPoliciesParsed = AdoptionPolicySchema.safeParse(adoptionPoliciesRaw);
  const adoptionPolicies = adoptionPoliciesParsed.success ? adoptionPoliciesParsed.data : undefined;

  return {
    // Map all backend fields
    rescueId: rescue.rescue_id || rescue.rescueId || '',
    name: rescue.name,
    email: rescue.email,
    phone: rescue.phone,
    address: rescue.address,
    city: rescue.city,
    county: rescue.county,
    postcode: rescue.postcode,
    country: rescue.country,
    website: rescue.website,
    donationUrl: rescue.donation_url ?? rescue.donationUrl ?? undefined,
    acceptsFosterApplications:
      rescue.accepts_foster_applications ?? rescue.acceptsFosterApplications,
    acceptsVolunteerApplications:
      rescue.accepts_volunteer_applications ?? rescue.acceptsVolunteerApplications,
    description: rescue.description,
    mission: rescue.mission,
    companiesHouseNumber: rescue.companies_house_number || rescue.companiesHouseNumber,
    charityRegistrationNumber:
      rescue.charity_registration_number || rescue.charityRegistrationNumber,
    contactPerson: rescue.contact_person || rescue.contactPerson || rescue.name,
    contactTitle: rescue.contact_title || rescue.contactTitle,
    contactEmail: rescue.contact_email || rescue.contactEmail,
    contactPhone: rescue.contact_phone || rescue.contactPhone,
    status: rescue.status,
    verifiedAt: rescue.verified_at || rescue.verifiedAt,
    verifiedBy: rescue.verified_by || rescue.verifiedBy,
    verificationSource: rescue.verification_source || rescue.verificationSource,
    verificationFailureReason:
      rescue.verification_failure_reason || rescue.verificationFailureReason,
    manualVerificationRequestedAt:
      rescue.manual_verification_requested_at || rescue.manualVerificationRequestedAt,
    settings: rescue.settings,
    adoptionPolicies,
    isDeleted: rescue.is_deleted || rescue.isDeleted || false,
    deletedAt: rescue.deleted_at || rescue.deletedAt,
    deletedBy: rescue.deleted_by || rescue.deletedBy,
    createdAt: rescue.created_at || rescue.createdAt || '',
    updatedAt: rescue.updated_at || rescue.updatedAt || '',

    // Computed properties for backwards compatibility
    verified: rescue.status === 'verified',
    location: {
      address: rescue.address,
      city: rescue.city,
      county: rescue.county,
      postcode: rescue.postcode,
      country: rescue.country,
    },
    type:
      rescue.type ||
      (rescue.companies_house_number ||
      rescue.companiesHouseNumber ||
      rescue.charity_registration_number ||
      rescue.charityRegistrationNumber
        ? 'organization'
        : 'individual'),
  };
};

/**
 * Rescue Service
 *
 * Provides comprehensive rescue organization data management including
 * rescue browsing, search, filtering, and pet retrieval by rescue.
 *
 * Features:
 * - Rescue profile browsing and retrieval
 * - Advanced search and filtering
 * - Pet lookup by rescue organization
 * - Featured rescue recommendations
 * - API data transformation (snake_case → camelCase)
 */
export class RescueService {
  private apiService: ApiService;
  private config: RescueServiceConfig;
  private baseUrl = '/api/v1/rescues';

  constructor(apiService?: ApiService, config: RescueServiceConfig = {}) {
    this.apiService = apiService || new ApiService();
    this.config = {
      debug: false,
      ...config,
    };
  }

  /**
   * Update service configuration
   */
  updateConfig(config: Partial<RescueServiceConfig>): void {
    this.config = { ...this.config, ...config };
    if (config.apiUrl) {
      this.apiService.updateConfig({ apiUrl: config.apiUrl });
    }
  }

  /**
   * Get a single rescue by ID
   */
  async getRescue(rescueId: string): Promise<Rescue> {
    try {
      const response = await this.apiService.get<{
        success: boolean;
        data: unknown;
        message?: string;
      }>(`${this.baseUrl}/${rescueId}`);

      if (response.success && response.data) {
        return transformRescueFromAPI(RescueAPIResponseSchema.parse(response.data));
      } else {
        throw new Error(response.message || 'Invalid API response structure');
      }
    } catch (error) {
      if (this.config.debug) {
        console.error('Failed to fetch rescue:', error);
      }
      throw error;
    }
  }

  /**
   * Get pets by rescue ID with pagination
   */
  async getPetsByRescue(
    rescueId: string,
    page: number = 1,
    limit: number = 20
  ): Promise<PaginatedResponse<Pet>> {
    try {
      const response = await this.apiService.get<{
        success: boolean;
        data: Pet[];
        meta: {
          page?: number;
          total?: number;
          totalPages?: number;
          hasNext?: boolean;
          hasPrev?: boolean;
        };
      }>(`/api/v1/pets/rescue/${rescueId}`, {
        page: page.toString(),
        limit: limit.toString(),
      });

      // Handle the API response structure
      if (response.success && response.data && response.meta) {
        return {
          data: response.data,
          pagination: {
            page: response.meta.page || page,
            limit: limit,
            total: response.meta.total || 0,
            totalPages: response.meta.totalPages || 1,
            hasNext: response.meta.hasNext || false,
            hasPrev: response.meta.hasPrev || false,
          },
        };
      } else {
        return {
          data: [],
          pagination: {
            page,
            limit,
            total: 0,
            totalPages: 1,
            hasNext: false,
            hasPrev: false,
          },
        };
      }
    } catch (error) {
      if (this.config.debug) {
        console.error('Failed to fetch pets by rescue:', error);
      }
      throw error;
    }
  }

  /**
   * Search rescues with filters and pagination
   */
  async searchRescues(filters: RescueSearchFilters = {}): Promise<PaginatedResponse<Rescue>> {
    try {
      // Build query parameters, filtering out undefined/null/empty values
      const queryParams: Record<string, string> = {};
      Object.entries(filters).forEach(([key, value]) => {
        if (value !== undefined && value !== null && value !== '') {
          queryParams[key] = String(value);
        }
      });

      const response = await this.apiService.get<{
        success: boolean;
        data: unknown[];
        pagination: {
          page?: number;
          limit?: number;
          total?: number;
          pages?: number;
        };
        message?: string;
      }>(this.baseUrl, queryParams);

      if (!response.success) {
        throw new Error(response.message || 'Search failed');
      }

      // Handle the API response structure
      if (response.success && response.data && response.pagination) {
        return {
          data: response.data.map((r) => transformRescueFromAPI(RescueAPIResponseSchema.parse(r))),
          pagination: {
            page: response.pagination.page || 1,
            limit: response.pagination.limit || 20,
            total: response.pagination.total || 0,
            totalPages: response.pagination.pages || 1,
            hasNext: (response.pagination.page || 1) < (response.pagination.pages || 1),
            hasPrev: (response.pagination.page || 1) > 1,
          },
        };
      } else {
        return {
          data: [],
          pagination: {
            page: 1,
            limit: 20,
            total: 0,
            totalPages: 1,
            hasNext: false,
            hasPrev: false,
          },
        };
      }
    } catch (error) {
      if (this.config.debug) {
        console.error('Failed to search rescues:', error);
      }
      throw error;
    }
  }

  /**
   * Get all rescues (helper method for debugging)
   */
  async getAllRescues(): Promise<Rescue[]> {
    const result = await this.searchRescues({ limit: 100 });
    return result.data;
  }

  /**
   * Get featured rescues
   */
  async getFeaturedRescues(limit: number = 10): Promise<Rescue[]> {
    try {
      const raw = await this.apiService.get<unknown>(`${this.baseUrl}/featured`, {
        limit: limit.toString(),
      });

      const parsed = FeaturedRescuesResponseSchema.parse(raw);
      const rescueData = Array.isArray(parsed) ? parsed : parsed.data;
      return rescueData.map(transformRescueFromAPI);
    } catch (error) {
      // Featured rescues are non-critical (homepage widget), so we keep
      // the [] fallback to avoid breaking the page. However, we always log
      // so failures are visible in any environment, not just debug mode.
      console.error('Failed to fetch featured rescues:', error);
      return [];
    }
  }

  /**
   * Update adoption policies for a rescue
   */
  async updateAdoptionPolicies(
    rescueId: string,
    adoptionPolicies: AdoptionPolicy
  ): Promise<AdoptionPolicy> {
    try {
      const response = await this.apiService.put<{
        success: boolean;
        data: unknown;
        message?: string;
      }>(`${this.baseUrl}/${rescueId}/adoption-policies`, adoptionPolicies);

      if (response.success && response.data) {
        return AdoptionPolicySchema.parse(response.data);
      } else {
        throw new Error(response.message || 'Failed to update adoption policies');
      }
    } catch (error) {
      if (this.config.debug) {
        console.error('Failed to update adoption policies:', error);
      }
      throw error;
    }
  }

  /**
   * Get adoption policies for a rescue
   */
  async getAdoptionPolicies(rescueId: string): Promise<AdoptionPolicy | null> {
    try {
      const response = await this.apiService.get<{
        success: boolean;
        data: unknown;
        message?: string;
      }>(`${this.baseUrl}/${rescueId}/adoption-policies`);

      const parsed = AdoptionPolicyResponseSchema.parse(response);
      if (parsed.success) {
        return parsed.data ?? null;
      } else {
        throw new Error(parsed.message || 'Failed to fetch adoption policies');
      }
    } catch (error) {
      if (this.config.debug) {
        console.error('Failed to fetch adoption policies:', error);
      }
      throw error;
    }
  }

  /**
   * Get configuration for debugging
   */
  getConfig(): RescueServiceConfig {
    return { ...this.config };
  }

  /**
   * Get the rescue's current adoption agreement template, or null when it has none
   */
  async getAgreementTemplate(rescueId: string): Promise<AgreementTemplateVersion | null> {
    const response = await this.apiService.get<{ data: unknown }>(
      `${this.baseUrl}/${rescueId}/adoption-agreement/template`
    );
    return AgreementTemplateVersionSchema.nullable().parse(response.data);
  }

  /**
   * List every saved version of the rescue's adoption agreement, newest first
   */
  async listAgreementTemplateVersions(
    rescueId: string
  ): Promise<AgreementTemplateVersionSummary[]> {
    const response = await this.apiService.get<{ data: unknown }>(
      `${this.baseUrl}/${rescueId}/adoption-agreement/template/versions`
    );
    return AgreementTemplateVersionSummarySchema.array().parse(response.data);
  }

  /**
   * Save the adoption agreement as a new version. Earlier versions are never changed.
   */
  async saveAgreementTemplateVersion(
    rescueId: string,
    template: AgreementTemplateForm
  ): Promise<AgreementTemplateVersion> {
    const response = await this.apiService.post<{ data: unknown }>(
      `${this.baseUrl}/${rescueId}/adoption-agreement/template/versions`,
      template
    );
    return AgreementTemplateVersionSchema.parse(response.data);
  }

  /**
   * Get whether the rescue asks adopters to sign an agreement
   */
  async getAgreementSettings(rescueId: string): Promise<AgreementSettings> {
    const response = await this.apiService.get<{ data: unknown }>(
      `${this.baseUrl}/${rescueId}/adoption-agreement/settings`
    );
    return AgreementSettingsSchema.parse(response.data);
  }

  /**
   * Turn adoption agreements on or off for the rescue
   */
  async updateAgreementSettings(
    rescueId: string,
    settings: AgreementSettings
  ): Promise<AgreementSettings> {
    const response = await this.apiService.put<{ data: unknown }>(
      `${this.baseUrl}/${rescueId}/adoption-agreement/settings`,
      settings
    );
    return AgreementSettingsSchema.parse(response.data);
  }

  /**
   * Get the settings of the rescue's website widget
   */
  async getEmbedSettings(rescueId: string): Promise<EmbedSettings> {
    const response = await this.apiService.get<{ data: unknown }>(
      `${this.baseUrl}/${rescueId}/embed-settings`
    );
    return EmbedSettingsSchema.parse(response.data);
  }

  /**
   * Turn the rescue's website widget on or off, or change its colours
   */
  async updateEmbedSettings(
    rescueId: string,
    changes: EmbedSettingsUpdate
  ): Promise<EmbedSettings> {
    const response = await this.apiService.patch<{ data: unknown }>(
      `${this.baseUrl}/${rescueId}/embed-settings`,
      changes
    );
    return EmbedSettingsSchema.parse(response.data);
  }
}

// Create and export singleton instance
export const rescueService = new RescueService();
