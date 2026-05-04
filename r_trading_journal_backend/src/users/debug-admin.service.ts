import { Injectable, OnModuleInit, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from './users.service';

@Injectable()
export class DebugAdminService implements OnModuleInit {
  private readonly logger = new Logger(DebugAdminService.name);

  constructor(
    private prisma: PrismaService,
    private configService: ConfigService,
    private usersService: UsersService,
  ) {}

  async onModuleInit() {
    const nodeEnv = this.configService.get<string>('NODE_ENV', 'development');
    const isDevelopment = nodeEnv === 'development' || nodeEnv !== 'production';

    if (!isDevelopment) {
      this.logger.log(
        'Skipping debug admin account creation (not in development mode)',
      );
      return;
    }

    await this.createDebugAdminAccount();
  }

  private async createDebugAdminAccount() {
    const adminEmail = 'admin@admin.com';
    const adminPassword = 'admin';
    const adminName = 'Debug Admin';

    try {
      const existingAdmin = await this.prisma.user.findUnique({
        where: { email: adminEmail },
      });
      if (existingAdmin) {
        this.logger.log(`Debug admin account already exists: ${adminEmail}`);
        return;
      }

      // Reuse UsersService.create so admin gets the same User + UserSettings +
      // Portfolio + Balance seed in one $transaction as a real signup.
      await this.usersService.create({
        email: adminEmail,
        password: adminPassword,
        name: adminName,
      });

      this.logger.log(
        `✅ Debug admin account created successfully: ${adminEmail} / ${adminPassword}`,
      );
    } catch (error) {
      const err = error as Error;
      this.logger.error(
        `Failed to create debug admin account: ${err.message}`,
        err.stack,
      );
    }
  }
}
