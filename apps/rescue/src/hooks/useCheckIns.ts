import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { listCheckIns, type CheckInsFilters } from '../services/checkInsService';

export const useCheckIns = (rescueId: string | null, filters: CheckInsFilters) =>
  useQuery({
    queryKey: ['rescue', rescueId, 'check-ins', filters],
    queryFn: () =>
      rescueId ? listCheckIns(rescueId, filters) : Promise.reject(new Error('No rescue ID')),
    enabled: rescueId !== null,
    placeholderData: keepPreviousData,
  });
