import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { visitSlotService, type NewVisitSlot } from '../services/visitSlotService';

const slotsKey = (rescueId: string | null) => ['rescue', rescueId, 'visit-slots'] as const;

/** The rescue's upcoming visit slots. Waits for the rescue id. */
export const useVisitSlots = (rescueId: string | null) =>
  useQuery({
    queryKey: slotsKey(rescueId),
    queryFn: () => visitSlotService.list(rescueId ?? ''),
    enabled: rescueId !== null,
    staleTime: 0,
  });

export const useCreateVisitSlot = (rescueId: string | null) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (slot: NewVisitSlot) => visitSlotService.create(rescueId ?? '', slot),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: slotsKey(rescueId) }),
  });
};

export const useRemoveVisitSlot = (rescueId: string | null) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (slotId: string) => visitSlotService.remove(rescueId ?? '', slotId),
    // A slot booked meanwhile cannot be removed; reload either way so the list shows that.
    onSettled: () => queryClient.invalidateQueries({ queryKey: slotsKey(rescueId) }),
  });
};
