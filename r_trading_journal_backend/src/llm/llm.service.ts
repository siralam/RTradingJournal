import {
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { LLM_PROVIDER } from './llm-provider.interface';
import type { LlmProvider } from './llm-provider.interface';
import type { LlmChatInput, LlmChatResult, LlmModel } from './llm.types';

/**
 * Provider-neutral facade for the backend's LLM features (first AI infra).
 *
 * This is the swap seam: the controller depends only on `LlmService`, which
 * delegates to whatever provider is bound to the `LLM_PROVIDER` token. Switching
 * providers means adding a new file implementing `LlmProvider` + flipping the
 * `useClass` binding in `llm.module.ts` — the service, controller, DTOs, and
 * HTTP contract stay untouched. Milestone 1 is a plain chat with NO import context.
 */
@Injectable()
export class LlmService {
  constructor(@Inject(LLM_PROVIDER) private readonly provider: LlmProvider) {}

  /** One chat turn. `userId` is hashed into an opaque tag for upstream abuse
   * attribution (never sent raw). Per-user cost/rate caps are deferred (a
   * documented pre-closed-alpha task) — there is no quota check here yet. */
  async chat(userId: string, request: LlmChatInput): Promise<LlmChatResult> {
    this.ensureAvailable();
    const userTag = createHash('sha256')
      .update(userId)
      .digest('hex')
      .slice(0, 32);
    return this.provider.chat({ ...request, userTag });
  }

  /** The free models the user may pick from (live catalog, cached). */
  async listModels(): Promise<LlmModel[]> {
    this.ensureAvailable();
    return this.provider.listFreeModels();
  }

  /** Fail closed when the provider is unconfigured (unset key) — mirrors the
   * Google-sign-in optional-provider convention (503, not a silent failure). */
  private ensureAvailable(): void {
    if (!this.provider.isConfigured()) {
      throw new ServiceUnavailableException(
        'AI features are not configured on this server',
      );
    }
  }
}
