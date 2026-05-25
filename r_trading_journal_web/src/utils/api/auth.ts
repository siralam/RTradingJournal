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

interface ChangePasswordPayload {
  /** Required when the user already has a password. */
  currentPassword?: string;
  newPassword: string;
  /**
   * Fresh Google ID token. Required only when the user has no local password
   * yet (Google sign-up setting an initial password); acts as a sensitive-
   * action step-up since `currentPassword` is unavailable in that branch.
   */
  idToken?: string;
}

export function changePassword(payload: ChangePasswordPayload): Promise<void> {
  return apiClient<void>('/auth/change-password', {
    method: 'POST',
    body: payload,
  });
}

interface AuthUser {
  id: string;
  email: string;
  name: string;
}

interface AuthResponse {
  accessToken: string;
  user?: AuthUser;
}

/** Sign in / sign up with a Google ID token (POST /auth/google). */
export function googleSignIn(idToken: string): Promise<AuthResponse> {
  return apiClient<AuthResponse>('/auth/google', {
    method: 'POST',
    body: { idToken },
    auth: false,
  });
}

/** Link a Google account to the current user (POST /auth/google/link, 204). */
export function googleLink(idToken: string): Promise<void> {
  return apiClient<void>('/auth/google/link', {
    method: 'POST',
    body: { idToken },
  });
}

/** Unlink the Google account from the current user (DELETE /auth/google/link, 204). */
export function googleUnlink(): Promise<void> {
  return apiClient<void>('/auth/google/link', {
    method: 'DELETE',
  });
}

/**
 * Revokes every other JWT for the acting user and returns a freshly minted
 * token for the calling session. Caller MUST atomically swap its stored
 * token with the returned one — a second call within seconds invalidates
 * the token returned by the first.
 */
export function signOutOtherSessions(
  currentPassword: string,
): Promise<AuthResponse> {
  return apiClient<AuthResponse>('/auth/sign-out-other-sessions', {
    method: 'POST',
    body: { currentPassword },
  });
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
