import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getNotifications, markAllNotificationsRead } from '../utils/api';
import type { AppNotification } from '../types';
import { queryKeys } from './queryKeys';

export function useNotifications() {
  return useQuery({
    queryKey: queryKeys.notifications.all,
    queryFn: getNotifications,
  });
}

/**
 * Marks every notification read. The cache is updated optimistically when the
 * mutation fires and the request is fire-and-forget by design (owner-accepted
 * trade-off): if it fails, the user simply sees the red dot again on the next
 * page load — no rollback, no error toast.
 */
export function useMarkAllNotificationsRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: markAllNotificationsRead,
    onMutate: async () => {
      // NOT the first half of a rollback pattern (there is deliberately no
      // onError rollback — ADR-40). The cancel exists so an in-flight GET
      // started before the mutation cannot resolve afterwards and clobber
      // the optimistic all-read cache back to unread.
      await queryClient.cancelQueries({
        queryKey: queryKeys.notifications.all,
      });
      queryClient.setQueryData<AppNotification[]>(
        queryKeys.notifications.all,
        (old) => old?.map((n) => (n.isRead ? n : { ...n, isRead: true })),
      );
    },
  });
}
