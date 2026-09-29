/**
 * What a signed-out visitor sees on a path inside the app layout.
 *
 * `/` is the public front page. `/login` is the same page with the sign-in
 * dialog open, and `/reset-password` is the same page with the "choose a new
 * password" dialog open (the link in the reset email). Every other app page
 * needs an account, so it sends the visitor to `/login`.
 */
export type LandingDialog = 'signIn' | 'resetPassword';

export type SignedOutView =
  | { kind: 'landing'; dialog: LandingDialog | null }
  | { kind: 'signIn' };

export function signedOutView(pathname: string): SignedOutView {
  if (pathname === '/') return { kind: 'landing', dialog: null };
  if (pathname === '/login') return { kind: 'landing', dialog: 'signIn' };
  if (pathname === '/reset-password') {
    return { kind: 'landing', dialog: 'resetPassword' };
  }
  return { kind: 'signIn' };
}
