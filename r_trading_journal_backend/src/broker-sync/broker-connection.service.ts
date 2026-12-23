import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  BrokerConnection,
  BrokerConnectionStatus,
  BrokerProvider,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PortfolioService } from '../portfolio/portfolio.service';
import { normalizeIanaTimezone } from '../common/utils/timezone';
import {
  BrokerSyncError,
  IBKR_DEFAULT_REPORT_TIMEZONE,
  IbkrFlexError,
} from './broker-sync.constants';
import { BrokerCredentialCipher } from './crypto/broker-credential.cipher';
import { IbkrFlexApiError, IbkrFlexClient } from './ibkr/ibkr-flex.client';
import { mapConnectionToDto } from './broker-sync.mappers';
import type {
  BrokerConnectionResponseDto,
  TestIbkrConnectionDto,
  TestIbkrConnectionResponseDto,
  UpsertIbkrConnectionDto,
} from './dto';

@Injectable()
export class BrokerConnectionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly portfolio: PortfolioService,
    private readonly cipher: BrokerCredentialCipher,
    private readonly ibkrClient: IbkrFlexClient,
  ) {}

  async getConnectionStatus(
    userId: string,
  ): Promise<BrokerConnectionResponseDto> {
    this.assertConfigured();
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);
    const conn = await this.prisma.brokerConnection.findFirst({
      where: { userId, portfolioId, provider: BrokerProvider.IBKR },
    });
    return mapConnectionToDto(conn);
  }

  async upsertIbkrConnection(
    userId: string,
    dto: UpsertIbkrConnectionDto,
  ): Promise<BrokerConnectionResponseDto> {
    this.assertConfigured();
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);
    const existing = await this.prisma.brokerConnection.findFirst({
      where: { userId, portfolioId, provider: BrokerProvider.IBKR },
    });

    const reportTimezone = this.resolveTimezone(
      dto.reportTimezone,
      existing?.reportTimezone ?? IBKR_DEFAULT_REPORT_TIMEZONE,
    );
    const flexQueryId = dto.flexQueryId.trim();
    const aad = this.connectionAad(userId, portfolioId);

    if (!existing) {
      if (!dto.token) {
        throw new BadRequestException({
          errorCode: BrokerSyncError.TOKEN_REQUIRED,
          message: 'An IBKR Flex token is required to create a connection.',
        });
      }
      try {
        const created = await this.prisma.brokerConnection.create({
          data: {
            userId,
            portfolioId,
            provider: BrokerProvider.IBKR,
            encryptedToken: this.cipher.encryptToken(dto.token, aad),
            tokenLast4: this.cipher.extractLast4(dto.token),
            flexQueryId,
            reportTimezone,
            autoSyncEnabled: dto.autoSyncEnabled ?? true,
            lastSyncStatus: BrokerConnectionStatus.OK,
          },
        });
        return mapConnectionToDto(created);
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002'
        ) {
          throw new ConflictException({
            errorCode: BrokerSyncError.CONNECTION_ALREADY_EXISTS,
            message: 'An IBKR connection already exists for this portfolio.',
          });
        }
        throw error;
      }
    }

    const credentialsChanged =
      dto.token !== undefined || flexQueryId !== existing.flexQueryId;

    const updated = await this.prisma.brokerConnection.update({
      where: { id: existing.id },
      data: {
        ...(dto.token !== undefined
          ? {
              encryptedToken: this.cipher.encryptToken(dto.token, aad),
              tokenLast4: this.cipher.extractLast4(dto.token),
            }
          : {}),
        flexQueryId,
        reportTimezone,
        ...(dto.autoSyncEnabled !== undefined
          ? { autoSyncEnabled: dto.autoSyncEnabled }
          : {}),
        ...(credentialsChanged
          ? {
              lastSyncStatus: BrokerConnectionStatus.OK,
              lastSyncErrorCode: null,
            }
          : {}),
      },
    });
    return mapConnectionToDto(updated);
  }

  async testIbkrConnection(
    userId: string,
    dto: TestIbkrConnectionDto,
  ): Promise<TestIbkrConnectionResponseDto> {
    this.assertConfigured();
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);
    let token = dto.token?.trim();
    let flexQueryId = dto.flexQueryId?.trim();

    if (!token || !flexQueryId) {
      const existing = await this.prisma.brokerConnection.findFirst({
        where: { userId, portfolioId, provider: BrokerProvider.IBKR },
      });
      if (!existing) {
        throw new NotFoundException({
          errorCode: BrokerSyncError.CONNECTION_NOT_FOUND,
          message: 'No saved IBKR connection found to test.',
        });
      }
      if (!token) {
        token = this.decryptStoredToken(
          existing.encryptedToken,
          this.connectionAad(existing.userId, existing.portfolioId),
        );
      }
      if (!flexQueryId) {
        flexQueryId = existing.flexQueryId ?? undefined;
      }
    }

    if (!flexQueryId) {
      throw new BadRequestException({
        errorCode: BrokerSyncError.INVALID_QUERY_ID,
        message: 'A Flex Query ID is required to test an IBKR connection.',
      });
    }

    try {
      await this.ibkrClient.testCredentials(token, flexQueryId);
    } catch (error) {
      throw this.mapIbkrError(error);
    }
    return { ok: true };
  }

  async deleteIbkrConnection(userId: string): Promise<void> {
    this.assertConfigured();
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);
    const existing = await this.prisma.brokerConnection.findFirst({
      where: { userId, portfolioId, provider: BrokerProvider.IBKR },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException({
        errorCode: BrokerSyncError.CONNECTION_NOT_FOUND,
        message: 'IBKR connection not found.',
      });
    }
    await this.prisma.brokerConnection.delete({ where: { id: existing.id } });
  }

  async getDecryptedConnectionForSync(
    userId: string,
    portfolioId?: string,
  ): Promise<{ connection: BrokerConnection; token: string }> {
    this.assertConfigured();
    const resolvedPortfolioId =
      portfolioId ?? (await this.portfolio.getDefaultPortfolioId(userId));
    const connection = await this.prisma.brokerConnection.findFirst({
      where: {
        userId,
        portfolioId: resolvedPortfolioId,
        provider: BrokerProvider.IBKR,
      },
    });
    if (!connection) {
      throw new NotFoundException({
        errorCode: BrokerSyncError.CONNECTION_NOT_FOUND,
        message: 'IBKR connection not found.',
      });
    }
    const token = this.decryptStoredToken(
      connection.encryptedToken,
      this.connectionAad(connection.userId, connection.portfolioId),
    );
    return { connection, token };
  }

  private assertConfigured(): void {
    if (!this.cipher.isConfigured()) {
      throw new ServiceUnavailableException({
        errorCode: BrokerSyncError.BROKER_SYNC_NOT_CONFIGURED,
        message: 'Broker sync credential encryption is not configured.',
      });
    }
  }

  private connectionAad(userId: string, portfolioId: string): string {
    return `${userId}:${portfolioId}:${BrokerProvider.IBKR}`;
  }

  private decryptStoredToken(encryptedToken: string, aad: string): string {
    try {
      return this.cipher.decryptToken(encryptedToken, aad);
    } catch {
      throw new InternalServerErrorException({
        errorCode: BrokerSyncError.CREDENTIAL_DECRYPT_FAILED,
        message:
          'Stored broker credentials could not be decrypted. Please reconnect.',
      });
    }
  }

  private resolveTimezone(raw: string | undefined, fallback: string): string {
    if (raw === undefined) return fallback;
    const normalized = normalizeIanaTimezone(raw);
    if (!normalized) {
      throw new BadRequestException({
        errorCode: BrokerSyncError.INVALID_TIMEZONE,
        message: `Invalid IANA timezone: "${raw}"`,
      });
    }
    return normalized;
  }

  private mapIbkrError(error: unknown): HttpException {
    if (error instanceof IbkrFlexApiError) {
      // Never return 401 for an IBKR token error; the web app treats 401 as an expired user JWT.
      switch (error.code) {
        case IbkrFlexError.TOKEN_EXPIRED:
        case IbkrFlexError.INVALID_QUERY_ID:
          return new HttpException(
            { errorCode: error.code, message: error.message },
            HttpStatus.UNPROCESSABLE_ENTITY,
          );
        case IbkrFlexError.RATE_LIMITED:
          return new HttpException(
            { errorCode: error.code, message: error.message },
            HttpStatus.TOO_MANY_REQUESTS,
          );
        default:
          return new ServiceUnavailableException({
            errorCode: error.code,
            message: error.message,
          });
      }
    }
    return new ServiceUnavailableException({
      errorCode: BrokerSyncError.UPSTREAM_UNAVAILABLE,
      message: 'Failed to reach IBKR Flex Web Service.',
    });
  }
}
