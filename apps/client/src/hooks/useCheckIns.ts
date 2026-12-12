import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  listMyPendingCheckIns,
  openRescueChat,
  respondToCheckIn,
  type CheckInAnswer,
} from '@/services/checkInService';

const PENDING_CHECK_INS_KEY = ['check-ins', 'pending'] as const;

export const useMyPendingCheckIns = (enabled: boolean) =>
  useQuery({
    queryKey: PENDING_CHECK_INS_KEY,
    queryFn: listMyPendingCheckIns,
    enabled,
  });

export const useRespondToCheckIn = (checkInId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (answer: CheckInAnswer) => respondToCheckIn(checkInId, answer),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: PENDING_CHECK_INS_KEY });
    },
  });
};

export const useOpenRescueChat = () =>
  useMutation({
    mutationFn: (applicationId: string) => openRescueChat(applicationId),
  });
