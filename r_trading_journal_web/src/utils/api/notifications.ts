import { AppNotification } from '../../types';
import { apiClient } from './client';

/** Latest 50 notifications for the authenticated user, newest first. */
export function getNotifications(): Promise<AppNotification[]> {
  return apiClient('/notifications');
}

/** Marks every unread notification as read (called when the popup opens). */
export function markAllNotificationsRead(): Promise<void> {
  return apiClient('/notifications/mark-all-read', { method: 'POST' });
}

/**
 * DEV ONLY — fires a notification to the authenticated user (the Developer
 * Tools widget). The backend returns 404 in production; real producers are
 * internal (ADR-40).
 */
export function createNotification(data: {
  title?: string;
  body: string;
  url?: string;
}): Promise<AppNotification> {
  return apiClient('/notifications', { method: 'POST', body: data });
}
