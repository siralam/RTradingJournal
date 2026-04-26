import { Tag } from '../../types';
import { apiClient } from './client';

export function getTags(): Promise<Tag[]> {
  return apiClient('/tags');
}

export function createTag(name: string, color?: string): Promise<Tag> {
  return apiClient('/tags', { method: 'POST', body: { name, color } });
}

export function updateTag(id: string, data: Partial<Tag>): Promise<Tag> {
  return apiClient(`/tags/${id}`, { method: 'PUT', body: data });
}

export function deleteTag(id: string): Promise<void> {
  return apiClient(`/tags/${id}`, { method: 'DELETE' });
}
