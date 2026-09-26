/**
 * What a signed-out visitor sees on a path inside the app layout.
 *
 * `/` is the public front page and `/login` is the same page with the
 * sign-in dialog open. Every other app page needs an account, so it sends
 * the visitor to `/login`.
 */
export type SignedOutView =
  | { kind: 'landing'; dialogOpen: boolean }
  | { kind: 'signIn' };

export function signedOutView(pathname: string): SignedOutView {
  if (pathname === '/') return { kind: 'landing', dialogOpen: false };
  if (pathname === '/login') return { kind: 'landing', dialogOpen: true };
  return { kind: 'signIn' };
}
