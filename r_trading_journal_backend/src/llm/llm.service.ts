import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { LLM_PROVIDER } from './llm-provider.interface';
import type { LlmProvider } from './llm-provider.interface';
import { LLM_ALLOWED_MODELS, LLM_ALLOWED_MODEL_IDS } from './llm.config';
import type { LlmChatInput, LlmChatResult, LlmModel } from './llm.types';
import { AiUsageService } from '../entitlements/ai-usage.service';

/**
 * Provider-neutral facade for the backend's LLM features (first AI infra).
 *
 * This is the swap seam: the controller depends only on `LlmService`, which
 * delegates to whatever provider is bound to the `LLM_PROVIDER` token. Switching
 * providers means adding a new file implementing `LlmProvider` + flipping the
 * `useClass` binding in `llm.module.ts` — the service, controller, DTOs, and
 * HTTP contract stay untouched. The service owns app policy (which models are
 * offered, `llm.config.ts`); the provider just executes a given model.
 */
@Injectable()
export class LlmService {
  private readonly logger = new Logger(LlmService.name);

  constructor(
    @Inject(LLM_PROVIDER) private readonly provider: LlmProvider,
    private readonly aiUsage: AiUsageService,
  ) {}

  /** One chat turn. `userId` is hashed into an opaque tag for upstream abuse
   * attribution (never sent raw). The requested model MUST be in the configured
   * allow-list — a cost guard so an arbitrary (possibly expensive) model can't
   * be invoked. The single chokepoint for the per-user monthly AI cost cap
   * (ADR-44): it gates BEFORE the call (429 once the cap is reached) and meters
   * the real USD cost AFTER — both the `/llm/chat` endpoint and the AI-import
   * extraction worker funnel through here. */
  async chat(userId: string, request: LlmChatInput): Promise<LlmChatResult> {
    this.ensureAvailable();
    if (!LLM_ALLOWED_MODEL_IDS.has(request.model)) {
      this.logger.warn(`Rejected chat for non-allowed model: ${request.model}`);
      throw new BadRequestException('Requested model is not allowed');
    }
    // Block before spending if the user has already hit the cap (throws 429).
    await this.aiUsage.assertWithinCap(userId);

    const userTag = createHash('sha256')
      .update(userId)
      .digest('hex')
      .slice(0, 32);
    const { costUsd, ...result } = await this.provider.chat({
      ...request,
      userTag,
    });

    // Meter the real spend after a successful call. Metering is BEST-EFFORT:
    // the provider call already happened (cost already incurred), so a ledger
    // write failure must NOT eat the reply the user already paid for — log and
    // carry on (under-counts that one call). A provider that didn't report a
    // cost (already logged) simply isn't metered — never fabricated.
    if (costUsd !== null) {
      try {
        await this.aiUsage.recordUsage(userId, new Prisma.Decimal(costUsd));
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.logger.error(
          `Failed to meter AI usage for user ${userId} (cost ${costUsd}): ${message}`,
        );
      }
    }
    // `costUsd` is intentionally dropped here — it must not reach the HTTP
    // boundary (ADR-44 non-transparency).
    return result;
  }

  /** The models the user may pick from — the configured allow-list (app policy,
   * `llm.config.ts`). No network call. */
  listModels(): LlmModel[] {
    this.ensureAvailable();
    return [...LLM_ALLOWED_MODELS];
  }

  /** The model id server-composed AI flows use (e.g. the import file-chat, where
   * the user does not pick a model). The single source of truth stays the
   * configured allow-list — callers never hardcode the id. 503 when AI is off. */
  getDefaultModelId(): string {
    this.ensureAvailable();
    const first = LLM_ALLOWED_MODELS[0];
    if (!first) {
      throw new ServiceUnavailableException('No AI model is configured');
    }
    return first.id;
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
