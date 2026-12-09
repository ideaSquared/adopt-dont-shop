import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import {
  listCheckIns,
  openAdopterChat,
  type CheckInsFilters,
  type RescueCheckIn,
} from '../services/checkInsService';

export const useCheckIns = (rescueId: string | null, filters: CheckInsFilters) =>
  useQuery({
    queryKey: ['rescue', rescueId, 'check-ins', filters],
    queryFn: () =>
      rescueId ? listCheckIns(rescueId, filters) : Promise.reject(new Error('No rescue ID')),
    enabled: rescueId !== null,
    placeholderData: keepPreviousData,
  });

// Takes the whole check-in so the page can tell which row's chat is opening.
export const useOpenAdopterChat = () =>
  useMutation({ mutationFn: (checkIn: RescueCheckIn) => openAdopterChat(checkIn) });
