import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { EXCHANGE_SEED } from './exchanges.seed';

@Injectable()
export class ExchangeSeedService implements OnModuleInit {
  private readonly logger = new Logger(ExchangeSeedService.name);

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
    const count = await this.prisma.exchange.count();
    if (count > 0) {
      this.logger.log(`Exchange table already populated (${count} rows)`);
      return;
    }

    this.logger.log(
      `Exchange table empty — seeding ${EXCHANGE_SEED.length} rows from static seed`,
    );
    await this.prisma.exchange.createMany({
      data: EXCHANGE_SEED.map((rec) => ({
        finnhubExchangeId: rec.finnhubExchangeId,
        name: rec.name,
        currency: rec.currency,
      })),
      skipDuplicates: true,
    });
    this.logger.log('Exchange seed complete');
  }
}
