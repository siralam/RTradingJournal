import {
  useQuery,
  useMutation,
  useQueryClient,
  keepPreviousData,
} from '@tanstack/react-query';
import { getTags, createTag, updateTag, deleteTag } from '../utils/api';
import type { Tag } from '../types';
import { queryKeys } from './queryKeys';

export function useTags(enabled = true) {
  return useQuery({
    queryKey: queryKeys.tags.all,
    queryFn: getTags,
    enabled,
    placeholderData: keepPreviousData,
  });
}

export function useCreateTag() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ name, color }: { name: string; color?: string }) =>
      createTag(name, color),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.tags.all });
    },
  });
}

export function useUpdateTag() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Partial<Tag> }) =>
      updateTag(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.tags.all });
      // The closed list's server search matches tag NAMES, so a rename or
      // delete can change which closed positions a cached search returns.
      queryClient.invalidateQueries({
        queryKey: queryKeys.positions.closedAll,
      });
    },
  });
}

export function useDeleteTag() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteTag(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.tags.all });
      // See useUpdateTag: closed search matches tag names on the server.
      queryClient.invalidateQueries({
        queryKey: queryKeys.positions.closedAll,
      });
    },
  });
}
