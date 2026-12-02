import {
  CatalogSchema,
  InvokeResponseSchema,
  type Catalog,
  type InvokeRequest,
  type InvokeResponse,
} from '@ideasquared/ops';

import { apiService } from './libraryServices';

// The ops service's shared contract. The dev server adds the bearer token (vite.config.ts).
export const opsService = {
  catalog: async (): Promise<Catalog> =>
    CatalogSchema.parse(await apiService.get<unknown>('/ops/v1/catalog')),
  invoke: async (request: InvokeRequest): Promise<InvokeResponse> =>
    InvokeResponseSchema.parse(await apiService.post<unknown>('/ops/v1/invoke', request)),
};
