import { apiClient } from './client';
import type { RoadmapItem } from '../../types';

/**
 * The published roadmap, in timeline order (first = top = nearest).
 *
 * A plain array with no envelope: array order IS the contract, and the server
 * sends both language variants raw for the client to choose between. Nothing
 * to parse on ingress — every field is a string or null, no decimals, no
 * dates.
 */
export function getRoadmap(): Promise<RoadmapItem[]> {
  return apiClient<RoadmapItem[]>('/roadmap');
}
