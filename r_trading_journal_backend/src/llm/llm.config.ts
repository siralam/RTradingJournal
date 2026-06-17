import type { LlmModel } from './llm.types';

/**
 * The models the app offers — APP-LEVEL policy, not a provider detail (the
 * provider just executes whatever model id it is handed). Edit THIS list to
 * add / swap / remove selectable models; nothing else in the codebase encodes
 * the choice. `GET /llm/models` returns this list, and `POST /llm/chat` only
 * runs a model whose id is in here (the cost guard — prevents an arbitrary,
 * possibly-expensive model from being invoked now that the account is funded).
 *
 * Today: a single paid model, DeepSeek V4 Flash (id confirmed from OpenRouter's
 * public catalog). Could be made env-overridable later; a constant is enough now.
 */
export const LLM_ALLOWED_MODELS: readonly LlmModel[] = [
  {
    id: 'deepseek/deepseek-v4-flash',
    label: 'DeepSeek V4 Flash',
    contextLength: 1_048_576,
  },
];

/** Fast membership set for the chat allow-list guard. */
export const LLM_ALLOWED_MODEL_IDS: ReadonlySet<string> = new Set(
  LLM_ALLOWED_MODELS.map((m) => m.id),
);
