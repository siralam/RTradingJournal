import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import {
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { AuthController } from './auth.controller';

// Metadata-level smoke tests. The CRITICAL bug found in the previous review
// — two adjacent decorator blocks with no method body between them, causing
// every decorator to bind to the WRONG handler — passed every unit test
// because nothing exercised the controller's route metadata. These tests
// fix that gap permanently: each handler is asserted to live at the correct
// HTTP method + path + status code. A future merge that inserts a new block
// in the wrong place will fail here loudly.

interface Expectation {
  handler: keyof InstanceType<typeof AuthController>;
  method: RequestMethod;
  path: string;
  status?: number; // omitted = framework default (200 GET / 201 POST)
}

const expectations: Expectation[] = [
  { handler: 'login', method: RequestMethod.POST, path: 'login' },
  { handler: 'getProfile', method: RequestMethod.GET, path: 'profile' },
  {
    handler: 'changePassword',
    method: RequestMethod.POST,
    path: 'change-password',
    status: 204,
  },
  {
    handler: 'signOutOtherSessions',
    method: RequestMethod.POST,
    path: 'sign-out-other-sessions',
    // No @HttpCode → framework default 201 for POST. Asserted explicitly
    // because the previous bug accidentally attached @HttpCode(204) here.
  },
  {
    handler: 'forgotPassword',
    method: RequestMethod.POST,
    path: 'forgot-password',
    status: 204,
  },
  {
    handler: 'resetPassword',
    method: RequestMethod.POST,
    path: 'reset-password',
    status: 204,
  },
  {
    handler: 'emailStatus',
    method: RequestMethod.POST,
    path: 'email-status',
    // @HttpCode(200) — defaults to 201 for POST otherwise, and the
    // onboarding card treats this as a "lookup" semantically.
    status: 200,
  },
  {
    handler: 'verifyEmailOtp',
    method: RequestMethod.POST,
    path: 'email-otp/verify',
    // @HttpCode(200) — verification result, not resource creation.
    status: 200,
  },
  {
    handler: 'resendEmailOtp',
    method: RequestMethod.POST,
    path: 'email-otp/resend',
    // @HttpCode(204) — fire-and-forget acknowledgment, no body.
    status: 204,
  },
];

describe('AuthController route metadata', () => {
  for (const { handler, method, path, status } of expectations) {
    it(`${handler} → ${RequestMethod[method]} /${path}${status ? ` (HTTP ${status})` : ''}`, () => {
      const fn = (
        AuthController.prototype as unknown as Record<string, unknown>
      )[handler];
      expect(typeof fn).toBe('function');
      expect(Reflect.getMetadata(PATH_METADATA, fn as object)).toBe(path);
      expect(Reflect.getMetadata(METHOD_METADATA, fn as object)).toBe(method);
      const httpCode = Reflect.getMetadata(HTTP_CODE_METADATA, fn as object) as
        | number
        | undefined;
      if (status === undefined) {
        expect(httpCode).toBeUndefined();
      } else {
        expect(httpCode).toBe(status);
      }
    });
  }
});
