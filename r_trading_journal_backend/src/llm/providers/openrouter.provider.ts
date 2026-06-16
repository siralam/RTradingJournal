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
import type { LlmChatRequest, LlmChatResult, LlmModel } from '../llm.types';

// ── OpenRouter-specific constants (kept HERE so the "all OpenRouter specifics
// live in this file" seam holds — neutral payload bounds stay in llm.constants).

/** OpenAI-compatible base URL. Swapping providers = a new provider file. */
const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';
/** Public (unauthenticated) model catalog — returns the OpenRouter shape with
 * `pricing` + the `:free` suffix that the typed SDK `models.list()` strips. */
const OPENROUTER_MODELS_URL = `${OPENROUTER_BASE_URL}/models`;
/** Optional `X-Title` app-attribution (OpenRouter analytics only; harmless). */
const OPENROUTER_APP_TITLE = 'R Trading Journal';
/** App-side request ceiling — OpenRouter documents NO default timeout. */
const LLM_REQUEST_TIMEOUT_MS = 60_000;
/** Model-catalog cache TTL (large catalog, changes slowly). */
const MODELS_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour

/** Subset of the OpenRouter `GET /models` row we read. The catalog has many
 * more fields; we only need id, name, context window, and pricing. */
interface OpenRouterModelRaw {
  id: string;
  name: string;
  context_length: number | null;
  pricing: { prompt: string; completion: string };
}
interface OpenRouterModelsResponse {
  data: OpenRouterModelRaw[];
}

/**
 * The ONE free-model predicate (objective 3). Free = the `:free` id convention
 * AND zero prompt+completion price. Kept as a single exported function so that
 * widening the selectable set later (e.g. to include a paid "DeepseekV4-Flash")
 * is a one-line change here — no other code encodes "what counts as selectable".
 */
export function isFreeModel(m: OpenRouterModelRaw): boolean {
  return (
    m.id.endsWith(':free') &&
    m.pricing.prompt === '0' &&
    m.pricing.completion === '0'
  );
}

/**
 * All OpenRouter / `openai`-SDK specifics live here. The provider holds the
 * client (or `null` when `OPENROUTER_API_KEY` is unset), performs the chat call,
 * fetches + caches the free-model catalog, and maps upstream errors onto Nest
 * HTTP exceptions so the rest of the module never imports `openai`.
 */
@Injectable()
export class OpenRouterProvider implements LlmProvider {
  private readonly logger = new Logger(OpenRouterProvider.name);
  private readonly client: OpenAI | null;
  private readonly apiKey: string;
  // Per-instance in-memory cache. Adequate at the single-instance / ~100-
  // concurrent target; a multi-instance future caches per instance (acceptable).
  private modelsCache: { at: number; models: LlmModel[] } | null = null;

  constructor(private readonly config: ConfigService) {
    // Treat unset OR empty-string the same — both mean "AI not configured".
    const key = this.config.get<string>('OPENROUTER_API_KEY') ?? '';
    this.apiKey = key;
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
  async chat(request: LlmChatRequest): Promise<LlmChatResult> {
    const client = this.requireClient();
    let completion: OpenAI.Chat.Completions.ChatCompletion;
    try {
      completion = await client.chat.completions.create({
        model: request.model,
        messages: request.messages.map((m) => ({
          role: m.role,
          content: m.content,
        })),
        ...(request.userTag ? { user: request.userTag } : {}),
      });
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
    };
  }

  /** Fetch + cache the live free-model catalog. The endpoint is public, but we
   * still send the key (harmless) for consistency + future-proofing. */
  async listFreeModels(): Promise<LlmModel[]> {
    const now = Date.now();
    if (this.modelsCache && now - this.modelsCache.at < MODELS_CACHE_TTL_MS) {
      return this.modelsCache.models;
    }

    let res: Response;
    try {
      res = await fetch(OPENROUTER_MODELS_URL, {
        headers: {
          Accept: 'application/json',
          ...(this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}),
        },
        signal: AbortSignal.timeout(LLM_REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      this.logger.warn(
        `OpenRouter models fetch failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw new BadGatewayException('Could not load the model catalog');
    }
    if (!res.ok) {
      this.logger.warn(`OpenRouter models fetch HTTP ${res.status}`);
      throw new BadGatewayException('Could not load the model catalog');
    }

    const body = (await res.json()) as OpenRouterModelsResponse;
    const models = body.data
      .filter(isFreeModel)
      .map(
        (m): LlmModel => ({
          id: m.id,
          label: m.name,
          contextLength: m.context_length,
        }),
      )
      .sort((a, b) => a.label.localeCompare(b.label));

    this.modelsCache = { at: now, models };
    return models;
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
