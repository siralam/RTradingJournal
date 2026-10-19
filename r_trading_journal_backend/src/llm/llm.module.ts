import { Module } from '@nestjs/common';
import { LlmController } from './llm.controller';
import { LlmService } from './llm.service';
import { LLM_PROVIDER } from './llm-provider.interface';
import { OpenRouterProvider } from './providers/openrouter.provider';
import { EntitlementsModule } from '../entitlements/entitlements.module';

/**
 * First AI infrastructure in the backend. `LlmService` is the provider-neutral
 * facade; `OpenRouterProvider` (bound to the `LLM_PROVIDER` token) is the only
 * OpenRouter/`openai`-SDK-aware piece — swap providers by changing the `useClass`
 * below. ConfigService is global (ConfigModule.forRoot), so no imports are needed;
 * the JwtAuthGuard works app-wide (same as the other feature controllers).
 * EntitlementsModule supplies AiUsageService for the per-user monthly cost cap.
 */
@Module({
  imports: [EntitlementsModule],
  controllers: [LlmController],
  providers: [
    LlmService,
    { provide: LLM_PROVIDER, useClass: OpenRouterProvider },
  ],
  exports: [LlmService],
})
export class LlmModule {}
