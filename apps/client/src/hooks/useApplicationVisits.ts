import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { applicationService } from '@/services';

const visitsKey = (applicationId: string) => ['applications', applicationId, 'visits'];
const slotsKey = (applicationId: string) => ['applications', applicationId, 'visit-slots'];
const timelineKey = (applicationId: string) => ['applications', applicationId, 'timeline'];

export const useApplicationVisits = (applicationId: string) =>
  useQuery({
    queryKey: visitsKey(applicationId),
    queryFn: () => applicationService.getVisits(applicationId),
  });

/** The times the rescue has free. The server refuses this for an application that is closed. */
export const useBookableSlots = (applicationId: string, enabled: boolean) =>
  useQuery({
    queryKey: slotsKey(applicationId),
    queryFn: () => applicationService.getBookableSlots(applicationId),
    enabled,
  });

export const useApplicationTimeline = (applicationId: string) =>
  useQuery({
    queryKey: timelineKey(applicationId),
    queryFn: () => applicationService.getApplicationTimeline(applicationId),
  });

export type VisitChange =
  | { kind: 'book'; slotId: string }
  | { kind: 'reschedule'; visitId: string; slotId: string; reason: string }
  | { kind: 'cancel'; visitId: string; reason: string };

const applyChange = (applicationId: string, change: VisitChange): Promise<void> => {
  switch (change.kind) {
    case 'book':
      return applicationService.bookVisit(applicationId, change.slotId);
    case 'reschedule':
      return applicationService.rescheduleVisit(applicationId, change.visitId, {
        slotId: change.slotId,
        reason: change.reason,
      });
    case 'cancel':
      return applicationService.cancelVisit(applicationId, change.visitId, change.reason);
  }
};

export const useChangeVisit = (applicationId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (change: VisitChange) => applyChange(applicationId, change),
    // The form shows the failure: the global mutation toast would be a second message.
    onError: () => undefined,
    // Reload after a refusal too. Someone else may have taken the time, or staff moved the visit.
    onSettled: () =>
      Promise.all(
        [visitsKey, slotsKey, timelineKey].map(key =>
          queryClient.invalidateQueries({ queryKey: key(applicationId) })
        )
      ),
  });
};
