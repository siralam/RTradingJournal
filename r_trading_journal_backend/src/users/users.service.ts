import {
  Injectable,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import type { User } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UserResponseDto } from './dto/user-response.dto';
import {
  DEFAULT_PORTFOLIO_CURRENCY,
  DEFAULT_PORTFOLIO_NAME,
  DEFAULT_R_PERCENTAGE,
  SUPPORTED_CURRENCIES,
} from '../portfolio/constants';

@Injectable()
export class UsersService {
  constructor(private prisma: PrismaService) {}

  async create(createUserDto: CreateUserDto): Promise<UserResponseDto> {
    // Check if user already exists
    const existingUser = await this.prisma.user.findUnique({
      where: { email: createUserDto.email },
    });

    if (existingUser) {
      throw new ConflictException('User with this email already exists');
    }

    // Hash password
    const hashedPassword = await bcrypt.hash(createUserDto.password, 10);

    // Create user, default UserSettings, default Portfolio, and zero Balance
    // rows per supported currency atomically. Eager Balance creation means
    // every later write hook can update an existing row instead of getOrCreate.
    const user = await this.prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          email: createUserDto.email,
          password: hashedPassword,
          name: createUserDto.name,
        },
      });

      await tx.userSettings.create({
        data: {
          userId: created.id,
          includeFXInPerformance: true,
        },
      });

      await tx.portfolio.create({
        data: {
          userId: created.id,
          name: DEFAULT_PORTFOLIO_NAME,
          currency: DEFAULT_PORTFOLIO_CURRENCY,
          rPercentage: DEFAULT_R_PERCENTAGE,
          balances: {
            create: SUPPORTED_CURRENCIES.map((currency) => ({
              currency,
              amount: '0',
            })),
          },
        },
      });

      return created;
    });

    return new UserResponseDto({
      id: user.id,
      email: user.email,
      name: user.name,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    });
  }

  async findByEmail(email: string) {
    return this.prisma.user.findUnique({
      where: { email },
    });
  }

  async findById(id: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    return user;
  }

  /**
   * Bump the user's `sessionsRevokedAt` watermark. `JwtStrategy.validate`
   * rejects any JWT issued before this timestamp, so every other live session
   * is invalidated on its next request. The caller is responsible for
   * re-issuing a fresh JWT to the acting session (see
   * `AuthService.signOutOtherSessions`).
   *
   * `at` is required (not defaulted to `new Date()`) so the caller can pin
   * the watermark to the same instant it uses for the new JWT's `iat` —
   * eliminates a wall-clock-drift race between the DB write and the sign().
   */
  async revokeOtherSessions(id: string, at: Date): Promise<User> {
    return this.prisma.user.update({
      where: { id },
      data: { sessionsRevokedAt: at },
    });
  }
}
