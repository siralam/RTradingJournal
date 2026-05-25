import type { AuthProfile } from '../../types';
import { apiClient } from './client';

interface LoginResponse {
  accessToken: string;
}

interface SignupResponse {
  id: string;
  email: string;
  name: string;
}

export function getAuthProfile(): Promise<AuthProfile> {
  return apiClient<AuthProfile>('/auth/profile');
}

export function signup(
  email: string,
  password: string,
  name: string,
): Promise<SignupResponse> {
  return apiClient('/users/signup', {
    method: 'POST',
    body: { email, password, name },
    auth: false,
  });
}

export function login(email: string, password: string): Promise<LoginResponse> {
  return apiClient('/auth/login', {
    method: 'POST',
    body: { email, password },
    auth: false,
  });
}
