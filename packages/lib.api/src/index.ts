// Main exports for @adopt-dont-shop/lib.api

// Services
export { ApiService, apiService, api } from './services/api-service';

// Typed gateway client, generated from the gateway's OpenAPI document
export {
  createGatewayClient,
  type GatewayClient,
  type GatewayMethod,
  type GatewayPath,
  type GatewayPathFor,
  type GatewayPaths,
  type GatewayRequest,
  type GatewayResponse,
} from './gateway-client/gateway-client';
export { gatewayClient } from './gateway-client/shared-client';

// Path constants for URL construction
export { API_PATHS, buildApiPath } from './constants/api-paths';

// Schemas (Zod) and inferred types
export { ImageUploadResponseSchema, type ImageUploadResponse } from './schemas/upload-schemas';

// Infrastructure
export * from './interceptors';
export * from './errors';

// Types
export type {
  // Configuration types
  ApiServiceConfig,
  ApiServiceOptions,
  FetchOptions,

  // Response types
  BaseResponse,
  ErrorResponse,
  ApiResponse,
  PaginatedResponse,

  // Pet types
  ApiPet,
  TransformedPet,
  PetImage,
  PetLocation,
  PetRescue,
} from './types';

// Re-export all types
export * from './types';
