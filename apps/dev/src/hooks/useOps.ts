import { useMutation, useQuery } from '@tanstack/react-query';
import type { InvokeRequest } from '@ideasquared/ops';

import { opsService } from '../services/opsService';

export const useCatalog = () =>
  useQuery({
    queryKey: ['ops-catalog'],
    queryFn: () => opsService.catalog(),
    // The catalog only changes when the ops service is redeployed.
    staleTime: Infinity,
  });

export const useInvoke = () =>
  useMutation({ mutationFn: (request: InvokeRequest) => opsService.invoke(request) });
