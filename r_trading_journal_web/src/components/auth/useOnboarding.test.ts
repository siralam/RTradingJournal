import { describe, expect, it } from 'vitest';

import {
  initialOnboardingState,
  onboardingReducer,
  type OnboardingState,
} from './useOnboarding';

const seed = (overrides: Partial<OnboardingState> = {}): OnboardingState => ({
  ...initialOnboardingState,
  ...overrides,
});

describe('onboardingReducer — field setters', () => {
  it('setEmail stores the value and clears emailError', () => {
    const after = onboardingReducer(seed({ emailError: 'bad' }), {
      type: 'setEmail',
      value: 'a@b.com',
    });
    expect(after.email).toBe('a@b.com');
    expect(after.emailError).toBe('');
  });

  it('setOtp clears otpError', () => {
    const after = onboardingReducer(seed({ otpError: 'wrong' }), {
      type: 'setOtp',
      value: '123',
    });
    expect(after.otp).toBe('123');
    expect(after.otpError).toBe('');
  });

  it('setPassword clears pwError', () => {
    const after = onboardingReducer(seed({ pwError: 'short' }), {
      type: 'setPassword',
      value: 'longer',
    });
    expect(after.password).toBe('longer');
    expect(after.pwError).toBe('');
  });

  it('setConfirm leaves other state alone', () => {
    const after = onboardingReducer(seed({ password: 'abc' }), {
      type: 'setConfirm',
      value: 'abc',
    });
    expect(after.confirm).toBe('abc');
    expect(after.password).toBe('abc');
  });

  it('loading toggles the in-flight flag', () => {
    expect(
      onboardingReducer(seed(), { type: 'loading', value: true }).loading,
    ).toBe(true);
    expect(
      onboardingReducer(seed({ loading: true }), {
        type: 'loading',
        value: false,
      }).loading,
    ).toBe(false);
  });

  it('setBanner stores and clears the banner', () => {
    const set = onboardingReducer(seed(), {
      type: 'setBanner',
      banner: { variant: 'info', msg: 'hi' },
    });
    expect(set.banner).toEqual({ variant: 'info', msg: 'hi' });
    const cleared = onboardingReducer(set, {
      type: 'setBanner',
      banner: null,
    });
    expect(cleared.banner).toBeNull();
  });

  it('setEmailError attaches a message without touching other fields', () => {
    const after = onboardingReducer(seed({ email: 'a@b.com' }), {
      type: 'setEmailError',
      msg: 'invalid format',
    });
    expect(after.emailError).toBe('invalid format');
    expect(after.email).toBe('a@b.com');
  });

  it('setMustUseGoogle toggles the flag', () => {
    expect(
      onboardingReducer(seed(), { type: 'setMustUseGoogle', value: true })
        .mustUseGoogle,
    ).toBe(true);
    expect(
      onboardingReducer(seed({ mustUseGoogle: true }), {
        type: 'setMustUseGoogle',
        value: false,
      }).mustUseGoogle,
    ).toBe(false);
  });
});

describe('onboardingReducer — transitions', () => {
  it('goToOtp starts cooldown and clears OTP fields', () => {
    const after = onboardingReducer(
      seed({
        screen: 'email',
        email: 'a@b.com',
        otp: '12',
        otpError: 'x',
        otpAttemptsLeft: 2,
        signupToken: 'old',
        loginToken: 'old',
      }),
      { type: 'goToOtp', cooldownSec: 30 },
    );
    expect(after.screen).toBe('otp');
    expect(after.otp).toBe('');
    expect(after.otpError).toBe('');
    expect(after.otpAttemptsLeft).toBeNull();
    expect(after.signupToken).toBeNull();
    expect(after.loginToken).toBeNull();
    expect(after.resendCooldownSec).toBe(30);
    expect(after.email).toBe('a@b.com');
  });

  it('goToPasswordSetup stores signupToken and clears password fields', () => {
    const after = onboardingReducer(
      seed({ screen: 'otp', otp: '123456', password: 'p', confirm: 'p' }),
      { type: 'goToPasswordSetup', signupToken: 'sgn' },
    );
    expect(after.screen).toBe('password-setup');
    expect(after.signupToken).toBe('sgn');
    expect(after.password).toBe('');
    expect(after.confirm).toBe('');
  });

  it('goToPasswordEntryWithLoginToken stores loginToken', () => {
    const after = onboardingReducer(seed({ screen: 'otp' }), {
      type: 'goToPasswordEntryWithLoginToken',
      loginToken: 'lgn',
    });
    expect(after.screen).toBe('password-entry');
    expect(after.loginToken).toBe('lgn');
    expect(after.password).toBe('');
  });

  it('goToPasswordEntry (no loginToken — trusted-device fast path) clears errors', () => {
    const after = onboardingReducer(
      seed({ pwError: 'old', pwAttemptsLeft: 1, loading: true }),
      { type: 'goToPasswordEntry' },
    );
    expect(after.screen).toBe('password-entry');
    expect(after.pwError).toBe('');
    expect(after.pwAttemptsLeft).toBeNull();
    expect(after.loading).toBe(false);
    expect(after.loginToken).toBeNull();
    expect(after.mustUseGoogle).toBe(false);
  });

  it('every goTo transition clears the banner', () => {
    const base = seed({ banner: { variant: 'error', msg: 'stale' } });
    expect(
      onboardingReducer(base, { type: 'goToOtp', cooldownSec: 30 }).banner,
    ).toBeNull();
    expect(
      onboardingReducer(base, { type: 'goToPasswordEntry' }).banner,
    ).toBeNull();
    expect(
      onboardingReducer(base, {
        type: 'goToPasswordSetup',
        signupToken: 's',
      }).banner,
    ).toBeNull();
    expect(
      onboardingReducer(base, {
        type: 'goToPasswordEntryWithLoginToken',
        loginToken: 'l',
      }).banner,
    ).toBeNull();
    expect(
      onboardingReducer(base, {
        type: 'goToSuccess',
        accessToken: 'jwt',
      }).banner,
    ).toBeNull();
  });

  it('every goTo transition resets mustUseGoogle', () => {
    const base = seed({ mustUseGoogle: true });
    expect(
      onboardingReducer(base, { type: 'goToOtp', cooldownSec: 30 })
        .mustUseGoogle,
    ).toBe(false);
    expect(
      onboardingReducer(base, { type: 'goToPasswordEntry' }).mustUseGoogle,
    ).toBe(false);
    expect(
      onboardingReducer(base, {
        type: 'goToPasswordSetup',
        signupToken: 's',
      }).mustUseGoogle,
    ).toBe(false);
    expect(
      onboardingReducer(base, {
        type: 'goToPasswordEntryWithLoginToken',
        loginToken: 'l',
      }).mustUseGoogle,
    ).toBe(false);
  });

  it('backWithBanner resets to initial state AND attaches the banner atomically', () => {
    const after = onboardingReducer(
      seed({
        screen: 'password-setup',
        email: 'a@b.com',
        otp: '12',
        password: 'x',
        signupToken: 't',
        pendingAccessToken: 'jwt',
      }),
      {
        type: 'backWithBanner',
        banner: { variant: 'error', msg: 'token expired' },
      },
    );
    expect(after.screen).toBe('email');
    expect(after.email).toBe('a@b.com');
    expect(after.banner).toEqual({ variant: 'error', msg: 'token expired' });
    expect(after.signupToken).toBeNull();
    expect(after.pendingAccessToken).toBeNull();
    expect(after.otp).toBe('');
    expect(after.password).toBe('');
  });

  it('back resets to initial state but preserves email', () => {
    const after = onboardingReducer(
      seed({
        screen: 'otp',
        email: 'a@b.com',
        otp: '12',
        password: 'x',
        signupToken: 't',
        otpAttemptsLeft: 3,
      }),
      { type: 'back' },
    );
    expect(after.screen).toBe('email');
    expect(after.email).toBe('a@b.com');
    expect(after.otp).toBe('');
    expect(after.password).toBe('');
    expect(after.signupToken).toBeNull();
    expect(after.otpAttemptsLeft).toBeNull();
  });

  it('goToSuccess flips loading off', () => {
    const after = onboardingReducer(seed({ loading: true }), {
      type: 'goToSuccess',
      accessToken: 'jwt',
    });
    expect(after.screen).toBe('success');
    expect(after.loading).toBe(false);
  });
});

describe('onboardingReducer — error setters', () => {
  it('setOtpError clears otp and attaches attempts + lock data', () => {
    const lockMs = Date.now() + 60_000;
    const after = onboardingReducer(seed({ otp: '123' }), {
      type: 'setOtpError',
      msg: 'wrong code',
      attemptsLeft: 2,
      lockedUntilMs: lockMs,
    });
    expect(after.otpError).toBe('wrong code');
    expect(after.otp).toBe('');
    expect(after.otpAttemptsLeft).toBe(2);
    expect(after.lockedUntilMs).toBe(lockMs);
  });

  it('setPwError attaches attempts + lock without clearing password', () => {
    const after = onboardingReducer(seed({ password: 'p' }), {
      type: 'setPwError',
      msg: 'bad',
      attemptsLeft: 1,
    });
    expect(after.pwError).toBe('bad');
    expect(after.pwAttemptsLeft).toBe(1);
    expect(after.password).toBe('p');
  });

  it('error setters with omitted attemptsLeft do NOT overwrite prior value', () => {
    const after = onboardingReducer(
      seed({ otpAttemptsLeft: 4, lockedUntilMs: 12_345 }),
      { type: 'setOtpError', msg: 'still wrong' },
    );
    expect(after.otpAttemptsLeft).toBe(4);
    expect(after.lockedUntilMs).toBe(12_345);
  });
});

describe('onboardingReducer — tick', () => {
  it('tickCooldown decrements resendCooldownSec by 1', () => {
    const after = onboardingReducer(seed({ resendCooldownSec: 5 }), {
      type: 'tickCooldown',
    });
    expect(after.resendCooldownSec).toBe(4);
  });

  it('tickCooldown returns same reference when nothing to update', () => {
    const before = seed();
    const after = onboardingReducer(before, { type: 'tickCooldown' });
    expect(after).toBe(before);
  });

  it('tickCooldown clears lockedUntilMs once the deadline elapses', () => {
    const past = Date.now() - 1_000;
    const after = onboardingReducer(seed({ lockedUntilMs: past }), {
      type: 'tickCooldown',
    });
    expect(after.lockedUntilMs).toBeNull();
  });

  it('tickCooldown leaves a future lockedUntilMs alone', () => {
    const future = Date.now() + 60_000;
    const before = seed({ lockedUntilMs: future });
    const after = onboardingReducer(before, { type: 'tickCooldown' });
    expect(after.lockedUntilMs).toBe(future);
  });

  it('setPwError with attemptsLeft:null explicitly clears stale count', () => {
    const after = onboardingReducer(
      seed({ pwAttemptsLeft: 3 }),
      {
        type: 'setPwError',
        msg: '',
        attemptsLeft: null,
      },
    );
    expect(after.pwAttemptsLeft).toBeNull();
  });

  it('setPwError with attemptsLeft omitted preserves the prior count', () => {
    const after = onboardingReducer(
      seed({ pwAttemptsLeft: 3 }),
      { type: 'setPwError', msg: 'incorrect' },
    );
    expect(after.pwAttemptsLeft).toBe(3);
  });

  it('every goTo transition clears pendingAccessToken', () => {
    const base = seed({ pendingAccessToken: 'jwt' });
    expect(
      onboardingReducer(base, { type: 'goToOtp', cooldownSec: 30 })
        .pendingAccessToken,
    ).toBeNull();
    expect(
      onboardingReducer(base, { type: 'goToPasswordEntry' }).pendingAccessToken,
    ).toBeNull();
    expect(
      onboardingReducer(base, {
        type: 'goToPasswordSetup',
        signupToken: 's',
      }).pendingAccessToken,
    ).toBeNull();
    expect(
      onboardingReducer(base, {
        type: 'goToPasswordEntryWithLoginToken',
        loginToken: 'l',
      }).pendingAccessToken,
    ).toBeNull();
  });

  it('goToSuccess stores pendingAccessToken from the action payload', () => {
    const after = onboardingReducer(seed({ loading: true }), {
      type: 'goToSuccess',
      accessToken: 'jwt-xyz',
    });
    expect(after.screen).toBe('success');
    expect(after.pendingAccessToken).toBe('jwt-xyz');
    expect(after.loading).toBe(false);
  });

  it('tickCooldown decrements resendCooldownSec to exactly 0', () => {
    const after = onboardingReducer(seed({ resendCooldownSec: 1 }), {
      type: 'tickCooldown',
    });
    expect(after.resendCooldownSec).toBe(0);
  });

  it('tickCooldown handles a combined cooldown + elapsed lock in one tick', () => {
    const past = Date.now() - 500;
    const after = onboardingReducer(
      seed({ resendCooldownSec: 5, lockedUntilMs: past }),
      { type: 'tickCooldown' },
    );
    expect(after.resendCooldownSec).toBe(4);
    expect(after.lockedUntilMs).toBeNull();
  });
});
