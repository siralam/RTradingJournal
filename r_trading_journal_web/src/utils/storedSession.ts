/** Where this device keeps its sign-in token (`useAuth` owns it). */
export const ACCESS_TOKEN_KEY = 'accessToken';

/**
 * Whether this device has a saved sign-in, read the same way `useAuth`
 * reads it on start. Lets the app start downloading the right first page
 * before React draws anything.
 */
export function hasStoredSession(): boolean {
  try {
    return localStorage.getItem(ACCESS_TOKEN_KEY) !== null;
  } catch {
    return false;
  }
}
