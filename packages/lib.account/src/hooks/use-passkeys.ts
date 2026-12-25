import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { addPasskey, listPasskeys, removePasskey, useAuth } from '@adopt-dont-shop/lib.auth';

// Keyed by user, like the notification preferences: a shared key could show one
// user's passkeys to the next.
const queryKeyFor = (userId: string | undefined) => ['passkeys', userId] as const;

export const usePasskeys = () => {
  const userId = useAuth().user?.userId;
  return useQuery({
    queryKey: queryKeyFor(userId),
    queryFn: listPasskeys,
    enabled: userId !== undefined,
  });
};

export const useAddPasskey = () => {
  const queryClient = useQueryClient();
  const userId = useAuth().user?.userId;
  return useMutation({
    mutationFn: addPasskey,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeyFor(userId) }),
  });
};

export const useRemovePasskey = () => {
  const queryClient = useQueryClient();
  const userId = useAuth().user?.userId;
  return useMutation({
    mutationFn: removePasskey,
    // Settled, not success: a passkey already removed elsewhere answers 404,
    // and the list should drop it either way.
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeyFor(userId) }),
  });
};
