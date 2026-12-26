import { ApiService, NotFoundError } from '@adopt-dont-shop/lib.api';
import {
  AgreementStatusSchema,
  AgreementToSignSchema,
  SignedAgreementSchema,
  type AgreementStatus,
  type AgreementToSign,
  type SignAgreementRequest,
  type SignedAgreement,
} from '../adoption-agreement';
import {
  ApplicationSchema,
  ApplicationWithPetInfoSchema,
  ApplicationListResponseSchema,
  ApplicationByPetResponseSchema,
  RescueApplicationsResponseSchema,
  ApplicationStatsSchema,
  DocumentUploadSchema,
  DocumentsResponseSchema,
  type Application,
  type ApplicationData,
  type ApplicationStatus,
  type ApplicationWithPetInfo,
  type DocumentUpload,
  type Document,
  type ApplicationStats,
} from '../schemas';
import { type ApplicationsServiceConfig } from '../types';
import {
  ApplicationTimelineEntrySchema,
  ApplicationVisitSchema,
  BookableSlotSchema,
  type ApplicationTimelineEntry,
  type ApplicationVisit,
  type BookableSlot,
} from '../visits';

export class ApplicationsService {
  private apiService: ApiService;
  private config: ApplicationsServiceConfig;
  private baseUrl = '/api/v1/applications';

  constructor(apiService?: ApiService, config: ApplicationsServiceConfig = {}) {
    this.apiService = apiService || new ApiService();
    this.config = {
      debug: false,
      ...config,
    };
  }

  updateConfig(config: Partial<ApplicationsServiceConfig>): void {
    this.config = { ...this.config, ...config };
    if (config.apiUrl) {
      this.apiService.updateConfig({ apiUrl: config.apiUrl });
    }
  }

  async submitApplication(applicationData: ApplicationData): Promise<Application> {
    try {
      const response = await this.apiService.post<{ data: unknown }>(this.baseUrl, applicationData);
      return ApplicationSchema.parse(response.data);
    } catch (error) {
      if (this.config.debug) {
        console.error('Failed to submit application:', error);
      }
      throw error;
    }
  }

  async updateApplication(
    applicationId: string,
    applicationData: Partial<ApplicationData>
  ): Promise<Application> {
    try {
      const response = await this.apiService.put<{ data: unknown }>(
        `${this.baseUrl}/${applicationId}`,
        applicationData
      );
      return ApplicationSchema.parse(response.data);
    } catch (error) {
      if (this.config.debug) {
        console.error('Failed to update application:', error);
      }
      throw error;
    }
  }

  async getApplicationById(applicationId: string): Promise<ApplicationWithPetInfo> {
    try {
      const response = await this.apiService.get<{ data: unknown }>(
        `${this.baseUrl}/${applicationId}`
      );
      return ApplicationWithPetInfoSchema.parse(response.data);
    } catch (error) {
      if (this.config.debug) {
        console.error('Failed to get application:', error);
      }
      throw error;
    }
  }

  async getUserApplications(userId?: string): Promise<ApplicationWithPetInfo[]> {
    try {
      const queryParams = userId ? { user_id: userId } : {};
      const response = await this.apiService.get<unknown>(this.baseUrl, queryParams);
      const parsed = ApplicationListResponseSchema.parse(response);
      if (!parsed.data) return [];
      return Array.isArray(parsed.data) ? parsed.data : (parsed.data.applications ?? []);
    } catch (error) {
      if (this.config.debug) {
        console.error('Failed to get user applications:', error);
      }
      throw error;
    }
  }

  async getApplicationByPetId(petId: string): Promise<Application | null> {
    try {
      const response = await this.apiService.get<unknown>(this.baseUrl, { pet_id: petId });
      const parsed = ApplicationByPetResponseSchema.parse(response);
      const applications = parsed.data?.data?.applications ?? [];
      return applications.length > 0 ? applications[0] : null;
    } catch (error) {
      if (this.config.debug) {
        console.error('Failed to get application by pet ID:', error);
      }
      return null;
    }
  }

  async updateApplicationStatus(
    id: string,
    status: ApplicationStatus,
    notes?: string
  ): Promise<Application> {
    try {
      const response = await this.apiService.patch<{ data: unknown }>(
        `${this.baseUrl}/${id}/status`,
        { status, notes }
      );
      return ApplicationSchema.parse(response.data);
    } catch (error) {
      if (this.config.debug) {
        console.error('Failed to update application status:', error);
      }
      throw error;
    }
  }

  async withdrawApplication(id: string, reason?: string): Promise<void> {
    try {
      await this.apiService.put(`${this.baseUrl}/${id}/withdraw`, { reason });
    } catch (error) {
      if (this.config.debug) {
        console.error('Failed to withdraw application:', error);
      }
      throw error;
    }
  }

  async uploadDocument(applicationId: string, file: File, type: string): Promise<DocumentUpload> {
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('type', type);
      const response = await this.apiService.post<{ data: unknown }>(
        `${this.baseUrl}/${applicationId}/documents`,
        formData
      );
      return DocumentUploadSchema.parse(response.data);
    } catch (error) {
      if (this.config.debug) {
        console.error('Failed to upload document:', error);
      }
      throw error;
    }
  }

  async removeDocument(applicationId: string, documentId: string): Promise<void> {
    try {
      await this.apiService.delete(`${this.baseUrl}/${applicationId}/documents/${documentId}`);
    } catch (error) {
      if (this.config.debug) {
        console.error('Failed to remove document:', error);
      }
      throw error;
    }
  }

  async getDocuments(applicationId: string): Promise<Document[]> {
    try {
      const response = await this.apiService.get<unknown>(
        `${this.baseUrl}/${applicationId}/documents`
      );
      const parsed = DocumentsResponseSchema.parse(response);
      return parsed.data ?? [];
    } catch (error) {
      if (this.config.debug) {
        console.error('Failed to get documents:', error);
      }
      throw error;
    }
  }

  /** The agreement waiting for the adopter's signature, or null when there is nothing to sign. */
  async getAgreementToSign(applicationId: string): Promise<AgreementToSign | null> {
    const response = await this.apiService.get<{ data: unknown }>(
      `${this.baseUrl}/${applicationId}/agreement/to-sign`
    );
    return AgreementToSignSchema.nullable().parse(response.data);
  }

  /** The signed agreement's details, or null when the application is unsigned. */
  async getSignedAgreement(applicationId: string): Promise<SignedAgreement | null> {
    try {
      const response = await this.apiService.get<{ data: unknown }>(
        `${this.baseUrl}/${applicationId}/agreement`
      );
      return SignedAgreementSchema.parse(response.data);
    } catch (error) {
      if (error instanceof NotFoundError) {
        return null;
      }
      throw error;
    }
  }

  /** Whether the application has a signed agreement or is waiting for one, for rescue staff. */
  async getAgreementStatus(applicationId: string): Promise<AgreementStatus> {
    const response = await this.apiService.get<{ data: unknown }>(
      `${this.baseUrl}/${applicationId}/agreement/status`
    );
    return AgreementStatusSchema.parse(response.data);
  }

  async signAgreement(
    applicationId: string,
    request: SignAgreementRequest
  ): Promise<SignedAgreement> {
    const response = await this.apiService.post<{ data: unknown }>(
      `${this.baseUrl}/${applicationId}/agreement/sign`,
      request
    );
    return SignedAgreementSchema.parse(response.data);
  }

  async downloadSignedAgreement(applicationId: string): Promise<Blob> {
    const response = await this.apiService.fetchRaw(
      `${this.baseUrl}/${applicationId}/agreement/download`
    );
    return response.blob();
  }

  /** The visits on the adopter's own application, open and finished. */
  async getVisits(applicationId: string): Promise<ApplicationVisit[]> {
    const response = await this.apiService.get<{ visits: unknown }>(
      `${this.baseUrl}/${applicationId}/home-visits`
    );
    return ApplicationVisitSchema.array().parse(response.visits);
  }

  /** The times the rescue has free for this application. */
  async getBookableSlots(applicationId: string): Promise<BookableSlot[]> {
    const response = await this.apiService.get<{ data: unknown }>(
      `${this.baseUrl}/${applicationId}/visit-slots`
    );
    return BookableSlotSchema.array().parse(response.data);
  }

  async bookVisit(applicationId: string, slotId: string): Promise<void> {
    await this.apiService.post(`${this.baseUrl}/${applicationId}/visit-booking`, { slotId });
  }

  async rescheduleVisit(
    applicationId: string,
    visitId: string,
    request: { slotId: string; reason: string }
  ): Promise<void> {
    await this.apiService.put(`${this.baseUrl}/${applicationId}/visit-booking/${visitId}`, request);
  }

  async cancelVisit(applicationId: string, visitId: string, reason: string): Promise<void> {
    await this.apiService.post(`${this.baseUrl}/${applicationId}/visit-booking/${visitId}/cancel`, {
      reason,
    });
  }

  /** Status changes and visits on the adopter's own application, oldest first. */
  async getApplicationTimeline(applicationId: string): Promise<ApplicationTimelineEntry[]> {
    const response = await this.apiService.get<{ timeline: unknown }>(
      `${this.baseUrl}/${applicationId}`,
      { timeline: 'true' }
    );
    return ApplicationTimelineEntrySchema.array().parse(response.timeline);
  }

  async getRescueApplications(
    rescueId?: string,
    options?: {
      status?: ApplicationStatus;
      search?: string;
      limit?: number;
      offset?: number;
    }
  ): Promise<Application[]> {
    try {
      const params = new URLSearchParams();
      if (rescueId) params.append('rescueId', rescueId);
      if (options?.status) params.append('status', options.status);
      if (options?.search) params.append('search', options.search);
      if (options?.limit) params.append('limit', options.limit.toString());
      if (options?.offset) params.append('offset', options.offset.toString());

      const queryString = params.toString();
      const url = `${this.baseUrl}${queryString ? `?${queryString}` : ''}`;

      const response = await this.apiService.get<unknown>(url);
      const parsed = RescueApplicationsResponseSchema.parse(response);
      return parsed.data;
    } catch (error) {
      if (this.config.debug) {
        console.error('Failed to get rescue applications:', error);
      }
      throw error;
    }
  }

  async getApplicationStats(rescueId?: string): Promise<ApplicationStats> {
    try {
      const params = rescueId ? `?${new URLSearchParams({ rescue: rescueId })}` : '';
      const response = await this.apiService.get<{ data: unknown }>(
        `${this.baseUrl}/stats${params}`
      );
      return ApplicationStatsSchema.parse(response.data ?? {});
    } catch (error) {
      if (this.config.debug) {
        console.error('Failed to get application stats:', error);
      }
      throw error;
    }
  }
}

// Create and export singleton instance
export const applicationsService = new ApplicationsService();
