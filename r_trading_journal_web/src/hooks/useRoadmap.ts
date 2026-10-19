import { useQuery } from '@tanstack/react-query';
import { getRoadmap } from '../utils/api';
import { queryKeys } from './queryKeys';

/**
 * The published roadmap.
 *
 * Content changes rarely and is identical for every user, so it is cached
 * generously — a visitor to this page is reading, not tracking a live number.
 */
export function useRoadmap() {
  return useQuery({
    queryKey: queryKeys.roadmap,
    queryFn: getRoadmap,
    staleTime: 5 * 60 * 1000,
  });
}
