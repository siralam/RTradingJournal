import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';

/**
 * Runs one Nest bootstrap pass without listening on HTTP so lifecycle hooks execute.
 * CryptoAssetRefreshService refreshes ranked assets in onModuleInit.
 */
async function main(): Promise<void> {
  const logger = new Logger('populate-ranked-crypto-once');
  logger.log(
    'Creating application context — ranked crypto refresh runs on startup.',
  );
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['log', 'warn', 'error'],
  });
  await app.close();
}

void main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
