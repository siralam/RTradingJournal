import { SetMetadata } from '@nestjs/common';
import type { ApiTokenScope } from '../api-token-scopes';

export const ALLOW_API_TOKEN_KEY = 'rtj:allow_api_token_scope';

/**
 * Explicitly opts a single controller handler method into personal API token
 * authentication and binds the required scope.
 *
 * Typed as `MethodDecorator` (rejects class-level misuse at compile time) and
 * read at the handler level ONLY (never inherited from class metadata) so
 * sensitive methods on an otherwise-allowed controller — such as `bulk-delete`,
 * `debug/nuke-all`, or `PUT /user/settings` — fail closed for API tokens.
 */
export const AllowApiToken = (scope: ApiTokenScope): MethodDecorator =>
  SetMetadata(ALLOW_API_TOKEN_KEY, scope);
