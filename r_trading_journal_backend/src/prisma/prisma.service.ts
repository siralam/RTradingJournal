import {
  Injectable,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import './prisma-decimal';

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnApplicationShutdown
{
  async onModuleInit(): Promise<void> {
    await this.$connect();
  }

  // onApplicationShutdown, NOT onModuleDestroy: Nest's close sequence runs
  // destroy hooks BEFORE the HTTP server closes, so disconnecting there
  // would cut the DB out from under in-flight requests during the shutdown
  // drain. onApplicationShutdown runs after the server has stopped
  // accepting and drained.
  async onApplicationShutdown(): Promise<void> {
    await this.$disconnect();
  }
}
