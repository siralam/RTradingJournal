import { UserSettings } from '../../types';
import { apiClient } from './client';
import {
  WireUserSettings,
  parseUserSettings,
  serializeUserSettingsInput,
} from './parsers';

export async function getUserSettings(): Promise<UserSettings> {
  const raw = await apiClient<WireUserSettings>('/user/settings');
  return parseUserSettings(raw);
}

export async function updateUserSettings(
  settings: Parameters<typeof serializeUserSettingsInput>[0],
): Promise<UserSettings> {
  const raw = await apiClient<WireUserSettings>('/user/settings', {
    method: 'PUT',
    body: serializeUserSettingsInput(settings),
  });
  return parseUserSettings(raw);
}
