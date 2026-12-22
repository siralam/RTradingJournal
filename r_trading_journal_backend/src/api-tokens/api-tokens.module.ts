import { Global, Module } from '@nestjs/common';
import { ApiTokensService } from './api-tokens.service';
import { JwtOrApiTokenGuard } from './guards/jwt-or-api-token.guard';

/**
 * Global auth module for personal API tokens (mirrors `PrismaModule` and
 * `RedisModule`). Kept global so any feature controller can apply
 * `@UseGuards(JwtOrApiTokenGuard)` without adding module imports or risking
 * dependency cycles.
 */
@Global()
@Module({
  providers: [ApiTokensService, JwtOrApiTokenGuard],
  exports: [ApiTokensService, JwtOrApiTokenGuard],
})
export class ApiTokensModule {}
