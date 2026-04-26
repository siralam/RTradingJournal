import { Injectable, OnModuleInit, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class DebugAdminService implements OnModuleInit {
  private readonly logger = new Logger(DebugAdminService.name);

  constructor(
    private prisma: PrismaService,
    private configService: ConfigService,
  ) {}

  async onModuleInit() {
    // Only create admin account in development/debug environment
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
      // Check if admin account already exists
      const existingAdmin = await this.prisma.user.findUnique({
        where: { email: adminEmail },
      });

      if (existingAdmin) {
        this.logger.log(`Debug admin account already exists: ${adminEmail}`);
        return;
      }

      // Hash password
      const hashedPassword = await bcrypt.hash(adminPassword, 10);

      // Create admin user
      const adminUser = await this.prisma.user.create({
        data: {
          email: adminEmail,
          password: hashedPassword,
          name: adminName,
        },
      });

      // Create default user settings for admin
      await this.prisma.userSettings.create({
        data: {
          userId: adminUser.id,
          currency: 'USD',
          rPercentage: 1.0,
          includeFXInPerformance: true,
        },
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
