import { UserSettings } from '../../types'
import { apiClient } from './client'

export function getUserSettings(): Promise<UserSettings> {
  return apiClient('/user/settings')
}

export function updateUserSettings(settings: UserSettings): Promise<UserSettings> {
  return apiClient('/user/settings', { method: 'PUT', body: settings })
}
