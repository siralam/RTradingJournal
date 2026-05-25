import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  setAccessToken,
  signup as apiSignup,
  login as apiLogin,
  googleSignIn as apiGoogleSignIn,
  ApiError,
} from '../utils/api';
import { Button } from './ds-primitives/button';
import { Input } from './ds-primitives/input';
import { Label } from './ds-primitives/label';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from './ds-primitives/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ds-primitives/tabs';
import { TrendingUp } from 'lucide-react';
import { GoogleSignInButton } from './GoogleSignInButton';
import { isGoogleConfigured } from '../utils/google';

function googleSignInErrorMessage(
  err: unknown,
  t: (key: string, options?: Record<string, string>) => string,
): string {
  if (
    err instanceof ApiError &&
    err.details &&
    typeof err.details === 'object'
  ) {
    const details = err.details as {
      code?: string;
      accountEmail?: string;
      linkedGoogleEmail?: string;
    };
    if (details.code === 'GOOGLE_ALREADY_LINKED_DIFFERENT') {
      const accountEmail = details.accountEmail ?? '';
      return details.linkedGoogleEmail
        ? t('auth.googleAlreadyLinkedDifferent', {
            accountEmail,
            linkedGoogleEmail: details.linkedGoogleEmail,
          })
        : t('auth.googleAlreadyLinkedDifferentNoEmail', { accountEmail });
    }
  }
  if (err instanceof ApiError && err.message) {
    return err.message;
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return t('auth.failedToSignIn');
}

interface LoginPageProps {
  onLogin: (accessToken: string) => void;
}

export function LoginPage({ onLogin }: LoginPageProps) {
  const { t } = useTranslation();
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');

  // Sign in state
  const [signInEmail, setSignInEmail] = useState('');
  const [signInPassword, setSignInPassword] = useState('');

  // Sign up state
  const [signUpEmail, setSignUpEmail] = useState('');
  const [signUpPassword, setSignUpPassword] = useState('');
  const [signUpName, setSignUpName] = useState('');

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setError('');
    setSuccessMessage('');

    try {
      const data = await apiLogin(signInEmail, signInPassword);

      if (data.accessToken) {
        setAccessToken(data.accessToken);
        onLogin(data.accessToken);
      } else {
        throw new Error(t('auth.noAccessToken'));
      }
    } catch (err) {
      console.error('Sign in error:', err);
      setError(
        (err instanceof Error ? err.message : null) || t('auth.failedToSignIn'),
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleSignUp = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setError('');
    setSuccessMessage('');

    try {
      // Mirror the backend's minimum password length (see is-strong-password
      // validator). The backend rejects anything shorter anyway; doing the
      // check here just gives a faster, friendlier error.
      if (signUpPassword.length < 8) {
        throw new Error(t('auth.passwordMinLength'));
      }

      // Sign up with NestJS backend
      console.log('Creating user account for:', signUpEmail);
      const userData = await apiSignup(signUpEmail, signUpPassword, signUpName);

      if (!userData || !userData.id) {
        throw new Error(t('auth.accountCreationFailed'));
      }

      console.log('User created successfully:', userData.id);

      // After successful signup, automatically log in
      const loginData = await apiLogin(signUpEmail, signUpPassword);

      if (loginData.accessToken) {
        console.log('User automatically signed in after signup');
        setAccessToken(loginData.accessToken);
        onLogin(loginData.accessToken);
      } else {
        // Signup successful but login failed - show success message
        setSuccessMessage(t('auth.accountCreatedSuccess'));
        // Clear the form
        setSignUpEmail('');
        setSignUpPassword('');
        setSignUpName('');
      }
    } catch (err) {
      console.error('Sign up error:', err);
      setError(
        (err instanceof Error ? err.message : null) || t('auth.failedToSignUp'),
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleGoogleToken = async (idToken: string) => {
    setIsLoading(true);
    setError('');
    setSuccessMessage('');
    try {
      const data = await apiGoogleSignIn(idToken);
      setAccessToken(data.accessToken);
      onLogin(data.accessToken);
    } catch (err) {
      console.error('Google sign in error:', err);
      setError(googleSignInErrorMessage(err, t));
    } finally {
      setIsLoading(false);
    }
  };

  const handleGoogleError = (err: Error) => {
    console.error('Google sign in error:', err);
    setError(err.message || t('auth.failedToSignIn'));
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-blue-50 to-indigo-100 p-4">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <div className="flex items-center justify-center gap-2 mb-4">
            <TrendingUp className="w-10 h-10 text-primary" />
          </div>
          <h1 className="text-primary">{t('app.name')}</h1>
          <p className="text-gray-600 mt-2">{t('app.tagline')}</p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>{t('auth.welcome')}</CardTitle>
            <CardDescription>{t('auth.signInDescription')}</CardDescription>
          </CardHeader>
          <CardContent>
            <Tabs defaultValue="signin">
              <TabsList className="grid w-full grid-cols-2">
                <TabsTrigger value="signin">{t('auth.signIn')}</TabsTrigger>
                <TabsTrigger value="signup">{t('auth.signUp')}</TabsTrigger>
              </TabsList>

              <TabsContent value="signin">
                <form onSubmit={handleSignIn} className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="signin-email">{t('auth.email')}</Label>
                    <Input
                      id="signin-email"
                      type="email"
                      placeholder={t('auth.emailPlaceholder')}
                      value={signInEmail}
                      onChange={(e) => setSignInEmail(e.target.value)}
                      required
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="signin-password">
                      {t('auth.password')}
                    </Label>
                    <Input
                      id="signin-password"
                      type="password"
                      value={signInPassword}
                      onChange={(e) => setSignInPassword(e.target.value)}
                      required
                    />
                  </div>
                  {error && (
                    <div className="text-red-600 text-sm bg-red-50 p-3 rounded">
                      {error}
                    </div>
                  )}
                  {successMessage && (
                    <div className="text-green-700 text-sm bg-green-50 p-3 rounded border border-green-200">
                      {successMessage}
                    </div>
                  )}
                  <Button
                    type="submit"
                    className="w-full bg-primary hover:bg-primary/90"
                    disabled={isLoading}
                  >
                    {isLoading ? t('auth.signingIn') : t('auth.signIn')}
                  </Button>
                </form>

                {isGoogleConfigured() && (
                  <div className="mt-4">
                    <div className="relative">
                      <div className="absolute inset-0 flex items-center">
                        <span className="w-full border-t" />
                      </div>
                      <div className="relative flex justify-center text-xs uppercase">
                        <span className="bg-white px-2 text-gray-500">
                          {t('auth.orContinueWith')}
                        </span>
                      </div>
                    </div>
                    <div className="mt-4 flex justify-center">
                      <GoogleSignInButton
                        onToken={(token) => {
                          void handleGoogleToken(token);
                        }}
                        onError={handleGoogleError}
                        text="signin_with"
                      />
                    </div>
                  </div>
                )}
              </TabsContent>

              <TabsContent value="signup">
                <form onSubmit={handleSignUp} className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="signup-name">{t('auth.name')}</Label>
                    <Input
                      id="signup-name"
                      type="text"
                      placeholder={t('auth.namePlaceholder')}
                      value={signUpName}
                      onChange={(e) => setSignUpName(e.target.value)}
                      required
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="signup-email">{t('auth.email')}</Label>
                    <Input
                      id="signup-email"
                      type="email"
                      placeholder={t('auth.emailPlaceholder')}
                      value={signUpEmail}
                      onChange={(e) => setSignUpEmail(e.target.value)}
                      required
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="signup-password">
                      {t('auth.password')}
                    </Label>
                    <Input
                      id="signup-password"
                      type="password"
                      value={signUpPassword}
                      onChange={(e) => setSignUpPassword(e.target.value)}
                      required
                      minLength={8}
                    />
                  </div>
                  {error && (
                    <div className="text-red-600 text-sm bg-red-50 p-3 rounded">
                      {error}
                    </div>
                  )}
                  {successMessage && (
                    <div className="text-green-700 text-sm bg-green-50 p-3 rounded border border-green-200">
                      {successMessage}
                    </div>
                  )}
                  <Button type="submit" className="w-full" disabled={isLoading}>
                    {isLoading
                      ? t('auth.creatingAccount')
                      : t('auth.createAccount')}
                  </Button>
                </form>
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
