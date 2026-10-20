import {
  BadGatewayException,
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';
import type { LlmProvider } from '../llm-provider.interface';
import type { LlmChatRequest, LlmProviderChatResult } from '../llm.types';
import { Decimal } from '../../common/decimal';

/** OpenRouter's request extension to return cost accounting in the response
 * `usage` object (`usage.cost`, USD). Not in the openai SDK param types. */
type OpenRouterChatParams =
  OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming & {
    usage?: { include?: boolean };
  };

/** OpenRouter adds a `cost` (USD, number) to the standard usage object when the
 * request opts in. Not in the openai SDK's `CompletionUsage` type. */
type OpenRouterUsage = OpenAI.CompletionUsage & { cost?: number };

// Transport is the official `openai` SDK with `baseURL` pointed at OpenRouter.
// `@openrouter/sdk` was rejected: its `chat.send` shape would tie the app to the
// vendor. The OpenAI chat-message shape is the deliberate provider seam (a swap
// means writing one new provider file). There is no multi-provider registry:
// that is over-engineering for one provider.
//
// ── OpenRouter-specific constants (kept HERE so the "all OpenRouter specifics
// live in this file" seam holds — neutral payload bounds stay in llm.constants).

/** OpenAI-compatible base URL. Swapping providers = a new provider file. */
const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';
/** Optional `X-Title` app-attribution (OpenRouter analytics only; harmless). */
const OPENROUTER_APP_TITLE = 'R Trading Journal';
/** App-side request ceiling — OpenRouter documents NO default timeout. */
const LLM_REQUEST_TIMEOUT_MS = 60_000;

/**
 * All OpenRouter / `openai`-SDK specifics live here. The provider holds the
 * client (or `null` when `OPENROUTER_API_KEY` is unset), performs the chat call,
 * and maps upstream errors onto Nest HTTP exceptions so the rest of the module
 * never imports `openai`. Which models the app offers is app policy elsewhere
 * (`llm.config.ts`); the provider just runs whatever model it is handed.
 */
@Injectable()
export class OpenRouterProvider implements LlmProvider {
  private readonly logger = new Logger(OpenRouterProvider.name);
  private readonly client: OpenAI | null;

  constructor(private readonly config: ConfigService) {
    // Treat unset OR empty-string the same — both mean "AI not configured".
    const key = this.config.get<string>('OPENROUTER_API_KEY') ?? '';
    const referer = this.config.get<string>('WEB_BASE_URL') ?? '';
    this.client = key
      ? new OpenAI({
          apiKey: key,
          baseURL: OPENROUTER_BASE_URL,
          timeout: LLM_REQUEST_TIMEOUT_MS,
          // Surface upstream failures immediately — the UI drives retry/model
          // choice. The SDK default (2) would silently retry 429s (which still
          // count against the free quota) and stack the 60s timeout per attempt.
          maxRetries: 0,
          // Attribution headers are optional (OpenRouter analytics only) and
          // harmless. HTTP-Referer is only sent when WEB_BASE_URL is set.
          defaultHeaders: {
            ...(referer ? { 'HTTP-Referer': referer } : {}),
            'X-Title': OPENROUTER_APP_TITLE,
          },
        })
      : null;
  }

  isConfigured(): boolean {
    return this.client !== null;
  }

  /** Non-streaming chat completion. Throws a mapped Nest HTTP exception on any
   * upstream failure; never returns fabricated text. */
  async chat(request: LlmChatRequest): Promise<LlmProviderChatResult> {
    const client = this.requireClient();
    const params: OpenRouterChatParams = {
      model: request.model,
      messages: request.messages.map((m) => ({
        role: m.role,
        content: m.content,
      })),
      ...(request.maxTokens ? { max_tokens: request.maxTokens } : {}),
      ...(request.userTag ? { user: request.userTag } : {}),
      // Opt in to OpenRouter's cost accounting so the response usage carries the
      // call's USD cost — the per-user monthly cap meters on real spend (ADR-44).
      usage: { include: true },
    };
    let completion: OpenAI.Chat.Completions.ChatCompletion;
    try {
      completion = await client.chat.completions.create(params);
    } catch (error) {
      throw this.mapChatError(error);
    }

    const choice = completion.choices[0];
    const content = choice?.message?.content;
    if (content == null || content === '') {
      // The model returned only tool_calls / a refusal / nothing. Surface loudly
      // rather than fabricate an empty reply (convention 14).
      this.logger.warn(
        `OpenRouter returned no text content (finish_reason=${choice?.finish_reason ?? 'n/a'})`,
      );
      throw new BadGatewayException('The model returned no text content');
    }

    // OpenRouter returns `usage.cost` (USD, number) when we opt in above. Read
    // it off the SDK-untyped extension and carry it as a decimal STRING (never a
    // float into the money pipeline). Absent/non-finite → null (not metered),
    // never a fabricated 0.
    const usage = completion.usage as OpenRouterUsage | undefined;
    const rawCost = usage?.cost;
    // `.toFixed()` (NOT String(number)) — a tiny cost like 1e-7 stringifies to
    // "1e-7", which violates the convention-9 "no scientific notation" decimal
    // wire format. Decimal#toFixed() always emits plain fixed-point.
    const costUsd =
      typeof rawCost === 'number' && Number.isFinite(rawCost)
        ? new Decimal(rawCost).toFixed()
        : null;
    if (costUsd === null) {
      this.logger.warn(
        `OpenRouter reported no usage.cost (model=${completion.model}) — this call will not be metered`,
      );
    }

    return {
      model: completion.model,
      content,
      finishReason: choice?.finish_reason ?? null,
      usage: completion.usage
        ? {
            promptTokens: completion.usage.prompt_tokens,
            completionTokens: completion.usage.completion_tokens,
            totalTokens: completion.usage.total_tokens,
          }
        : null,
      costUsd,
    };
  }

  private requireClient(): OpenAI {
    if (!this.client) {
      throw new ServiceUnavailableException(
        'AI features are not configured on this server',
      );
    }
    return this.client;
  }

  /** Map an upstream error onto a Nest HTTP exception. 400 (bad model id/params)
   * is the caller's input → surface as 400; everything else (401 bad key, 402
   * credits, 5xx provider) is a server-side/provider failure → 502, except 429
   * which passes through as 429. */
  private mapChatError(error: unknown): HttpException {
    if (error instanceof OpenAI.APIError) {
      // `APIError.status` is loosely typed by the SDK — narrow it explicitly.
      const status = typeof error.status === 'number' ? error.status : 502;
      this.logger.warn(`OpenRouter chat failed (${status}): ${error.message}`);
      if (status === 429) {
        return new HttpException(
          'The AI provider is rate limited. Please try again shortly.',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      if (status === 400) {
        return new BadRequestException(error.message || 'Invalid chat request');
      }
      return new BadGatewayException(
        'The AI provider could not complete the request',
      );
    }
    this.logger.error(
      `Unexpected LLM error: ${error instanceof Error ? error.message : String(error)}`,
    );
    return new BadGatewayException(
      'The AI provider could not complete the request',
    );
  }
}
