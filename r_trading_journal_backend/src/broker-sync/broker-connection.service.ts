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
  FUTU_DEFAULT_CASH_LOG_CURRENCY,
  FUTU_DEFAULT_REPORT_TIMEZONE,
  FutuApiErrorCode,
  IBKR_DEFAULT_REPORT_TIMEZONE,
  IbkrFlexError,
} from './broker-sync.constants';
import { BrokerCredentialCipher } from './crypto/broker-credential.cipher';
import { IbkrFlexApiError, IbkrFlexClient } from './ibkr/ibkr-flex.client';
import {
  FutuPrivateKeyError,
  derivePublicKeyPem,
  generateFutuEd25519KeyPair,
  validateFutuPrivateKeyPem,
} from './futu/futu-auth.signer';
import { FutuApiError, FutuOpenApiClient } from './futu/futu-openapi.client';
import type { FutuProviderConfig } from './futu/futu-openapi.types';
import {
  parseFutuCredentialBundle,
  parseFutuProviderConfig,
} from './futu/futu-sync.adapter';
import { mapConnectionToDto } from './broker-sync.mappers';
import type {
  BrokerConnectionResponseDto,
  GenerateFutuKeyPairResponseDto,
  TestFutuConnectionDto,
  TestFutuConnectionResponseDto,
  TestIbkrConnectionDto,
  TestIbkrConnectionResponseDto,
  UpsertFutuConnectionDto,
  UpsertIbkrConnectionDto,
} from './dto';

function normalizeAccountIds(ids: readonly string[]): string[] {
  return [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
}

function sameStringSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const setA = new Set(a);
  return b.every((item) => setA.has(item));
}

@Injectable()
export class BrokerConnectionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly portfolio: PortfolioService,
    private readonly cipher: BrokerCredentialCipher,
    private readonly ibkrClient: IbkrFlexClient,
    private readonly futuClient: FutuOpenApiClient,
  ) {}

  async listConnectionsStatus(
    userId: string,
  ): Promise<BrokerConnectionResponseDto[]> {
    this.assertConfigured();
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);
    const conns = await this.prisma.brokerConnection.findMany({
      where: { userId, portfolioId },
    });
    const byProvider = new Map<BrokerProvider, BrokerConnection>();
    for (const conn of conns) {
      byProvider.set(conn.provider, conn);
    }
    return [
      mapConnectionToDto(
        byProvider.get(BrokerProvider.IBKR) ?? null,
        BrokerProvider.IBKR,
      ),
      mapConnectionToDto(
        byProvider.get(BrokerProvider.FUTU) ?? null,
        BrokerProvider.FUTU,
      ),
    ];
  }

  async getConnectionStatus(
    userId: string,
  ): Promise<BrokerConnectionResponseDto> {
    this.assertConfigured();
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);
    const conn = await this.prisma.brokerConnection.findFirst({
      where: { userId, portfolioId, provider: BrokerProvider.IBKR },
    });
    return mapConnectionToDto(conn, BrokerProvider.IBKR);
  }

  async getFutuConnectionStatus(
    userId: string,
  ): Promise<BrokerConnectionResponseDto> {
    this.assertConfigured();
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);
    const conn = await this.prisma.brokerConnection.findFirst({
      where: { userId, portfolioId, provider: BrokerProvider.FUTU },
    });
    return mapConnectionToDto(conn, BrokerProvider.FUTU);
  }

  generateFutuKeyPair(): GenerateFutuKeyPairResponseDto {
    return generateFutuEd25519KeyPair();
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
    const aad = this.connectionAad(userId, portfolioId, BrokerProvider.IBKR);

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
            autoApproveEnabled: dto.autoApproveEnabled ?? false,
            lastSyncStatus: BrokerConnectionStatus.OK,
          },
        });
        return mapConnectionToDto(created, BrokerProvider.IBKR);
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
        ...(dto.autoApproveEnabled !== undefined
          ? { autoApproveEnabled: dto.autoApproveEnabled }
          : {}),
        ...(credentialsChanged
          ? {
              lastSyncStatus: BrokerConnectionStatus.OK,
              lastSyncErrorCode: null,
            }
          : {}),
      },
    });
    return mapConnectionToDto(updated, BrokerProvider.IBKR);
  }

  async upsertFutuConnection(
    userId: string,
    dto: UpsertFutuConnectionDto,
  ): Promise<BrokerConnectionResponseDto> {
    this.assertConfigured();
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);
    const existing = await this.prisma.brokerConnection.findFirst({
      where: { userId, portfolioId, provider: BrokerProvider.FUTU },
    });

    const reportTimezone = this.resolveTimezone(
      dto.reportTimezone,
      existing?.reportTimezone ?? FUTU_DEFAULT_REPORT_TIMEZONE,
    );
    const aad = this.connectionAad(userId, portfolioId, BrokerProvider.FUTU);

    if (!existing) {
      const appKey = dto.appKey?.trim();
      const privateKeyPem = dto.privateKeyPem?.trim();
      if (!appKey) {
        throw new BadRequestException({
          errorCode: BrokerSyncError.TOKEN_REQUIRED,
          message: 'A Futu AppKey is required to create a connection.',
        });
      }
      if (!privateKeyPem) {
        throw new BadRequestException({
          errorCode: BrokerSyncError.INVALID_PRIVATE_KEY,
          message: 'A private key PEM is required to create a connection.',
        });
      }
      const publicKeyPem = this.validateAndDerivePublicKey(privateKeyPem);
      const selectedAccountIds = normalizeAccountIds(
        dto.selectedAccountIds ?? [],
      );
      const providerConfig: FutuProviderConfig = {
        publicKeyPem,
        authorizedAccounts: [],
        selectedAccountIds,
        defaultCashLogCurrency: (
          dto.defaultCashLogCurrency ?? FUTU_DEFAULT_CASH_LOG_CURRENCY
        )
          .trim()
          .toUpperCase(),
      };
      const bundle = JSON.stringify({ appKey, privateKeyPem });

      try {
        const created = await this.prisma.brokerConnection.create({
          data: {
            userId,
            portfolioId,
            provider: BrokerProvider.FUTU,
            encryptedToken: this.cipher.encryptToken(bundle, aad),
            tokenLast4: this.cipher.extractLast4(appKey),
            flexQueryId: null,
            providerConfig: providerConfig as unknown as Prisma.InputJsonValue,
            reportTimezone,
            autoSyncEnabled: dto.autoSyncEnabled ?? true,
            autoApproveEnabled: dto.autoApproveEnabled ?? false,
            lastSyncStatus: BrokerConnectionStatus.OK,
          },
        });
        return mapConnectionToDto(created, BrokerProvider.FUTU);
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002'
        ) {
          throw new ConflictException({
            errorCode: BrokerSyncError.CONNECTION_ALREADY_EXISTS,
            message: 'A Futu connection already exists for this portfolio.',
          });
        }
        throw error;
      }
    }

    const existingConfig = parseFutuProviderConfig(existing.providerConfig);
    const hasNewAppKey = dto.appKey !== undefined;
    const hasNewPrivateKey = dto.privateKeyPem !== undefined;
    const credentialsChanged = hasNewAppKey || hasNewPrivateKey;

    let nextEncryptedToken = existing.encryptedToken;
    let nextTokenLast4 = existing.tokenLast4;
    let nextPublicKeyPem = existingConfig.publicKeyPem;

    if (credentialsChanged) {
      const existingBundle = parseFutuCredentialBundle(
        this.decryptStoredToken(existing.encryptedToken, aad),
      );
      const appKey = dto.appKey?.trim() || existingBundle.appKey;
      const privateKeyPem =
        dto.privateKeyPem?.trim() || existingBundle.privateKeyPem;
      nextPublicKeyPem = this.validateAndDerivePublicKey(privateKeyPem);
      nextEncryptedToken = this.cipher.encryptToken(
        JSON.stringify({ appKey, privateKeyPem }),
        aad,
      );
      nextTokenLast4 = this.cipher.extractLast4(appKey);
    }

    const nextSelectedAccountIds =
      dto.selectedAccountIds !== undefined
        ? normalizeAccountIds(dto.selectedAccountIds)
        : existingConfig.selectedAccountIds;
    const accountsChanged = !sameStringSet(
      nextSelectedAccountIds,
      existingConfig.selectedAccountIds,
    );
    const nextConfig: FutuProviderConfig = {
      publicKeyPem: nextPublicKeyPem,
      authorizedAccounts: credentialsChanged
        ? []
        : existingConfig.authorizedAccounts,
      selectedAccountIds: nextSelectedAccountIds,
      defaultCashLogCurrency:
        dto.defaultCashLogCurrency !== undefined
          ? dto.defaultCashLogCurrency.trim().toUpperCase()
          : existingConfig.defaultCashLogCurrency,
    };

    const updated = await this.prisma.brokerConnection.update({
      where: { id: existing.id },
      data: {
        encryptedToken: nextEncryptedToken,
        tokenLast4: nextTokenLast4,
        flexQueryId: null,
        providerConfig: nextConfig as unknown as Prisma.InputJsonValue,
        reportTimezone,
        ...(dto.autoSyncEnabled !== undefined
          ? { autoSyncEnabled: dto.autoSyncEnabled }
          : {}),
        ...(dto.autoApproveEnabled !== undefined
          ? { autoApproveEnabled: dto.autoApproveEnabled }
          : {}),
        ...(credentialsChanged || accountsChanged
          ? {
              lastSyncStatus: BrokerConnectionStatus.OK,
              lastSyncErrorCode: null,
            }
          : {}),
      },
    });
    return mapConnectionToDto(updated, BrokerProvider.FUTU);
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
          this.connectionAad(
            existing.userId,
            existing.portfolioId,
            BrokerProvider.IBKR,
          ),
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

  async testFutuConnection(
    userId: string,
    dto: TestFutuConnectionDto,
  ): Promise<TestFutuConnectionResponseDto> {
    this.assertConfigured();
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);
    let appKey = dto.appKey?.trim();
    let privateKeyPem = dto.privateKeyPem?.trim();
    let testingSavedConnection = false;
    let existing: BrokerConnection | null = null;

    if (!appKey || !privateKeyPem) {
      testingSavedConnection = !dto.appKey && !dto.privateKeyPem;
      existing = await this.prisma.brokerConnection.findFirst({
        where: { userId, portfolioId, provider: BrokerProvider.FUTU },
      });
      if (!existing) {
        throw new NotFoundException({
          errorCode: BrokerSyncError.CONNECTION_NOT_FOUND,
          message: 'No saved Futu connection found to test.',
        });
      }
      const bundle = parseFutuCredentialBundle(
        this.decryptStoredToken(
          existing.encryptedToken,
          this.connectionAad(
            existing.userId,
            existing.portfolioId,
            BrokerProvider.FUTU,
          ),
        ),
      );
      if (!appKey) appKey = bundle.appKey;
      if (!privateKeyPem) privateKeyPem = bundle.privateKeyPem;
    }

    this.validateAndDerivePublicKey(privateKeyPem);

    let accounts;
    try {
      accounts = await this.futuClient.getAuthorizedAccounts({
        appKey,
        privateKeyPem,
      });
    } catch (error) {
      throw this.mapFutuError(error);
    }

    if (accounts.length === 0) {
      throw new HttpException(
        {
          errorCode: BrokerSyncError.NO_AUTHORIZED_ACCOUNTS,
          message: 'No authorized Futu trading accounts found for this AppKey.',
        },
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    if (dto.selectedAccountIds && dto.selectedAccountIds.length > 0) {
      const selectedSet = new Set(normalizeAccountIds(dto.selectedAccountIds));
      const matched = accounts.some((acc) => selectedSet.has(acc.accountId));
      if (!matched) {
        throw new HttpException(
          {
            errorCode: BrokerSyncError.NO_AUTHORIZED_ACCOUNTS,
            message: 'None of the selected Futu accounts are authorized.',
          },
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }
    }

    if (testingSavedConnection && existing) {
      const currentConfig = parseFutuProviderConfig(existing.providerConfig);
      const nextConfig: FutuProviderConfig = {
        ...currentConfig,
        authorizedAccounts: accounts,
      };
      await this.prisma.brokerConnection.update({
        where: { id: existing.id },
        data: {
          providerConfig: nextConfig as unknown as Prisma.InputJsonValue,
        },
      });
    }

    return { ok: true, accounts };
  }

  async deleteIbkrConnection(userId: string): Promise<void> {
    return this.deleteConnection(userId, BrokerProvider.IBKR);
  }

  async deleteFutuConnection(userId: string): Promise<void> {
    return this.deleteConnection(userId, BrokerProvider.FUTU);
  }

  async getDecryptedConnectionForSync(
    userId: string,
    provider: BrokerProvider = BrokerProvider.IBKR,
    portfolioId?: string,
  ): Promise<{ connection: BrokerConnection; token: string }> {
    this.assertConfigured();
    const resolvedPortfolioId =
      portfolioId ?? (await this.portfolio.getDefaultPortfolioId(userId));
    const connection = await this.prisma.brokerConnection.findFirst({
      where: {
        userId,
        portfolioId: resolvedPortfolioId,
        provider,
      },
    });
    if (!connection) {
      throw new NotFoundException({
        errorCode: BrokerSyncError.CONNECTION_NOT_FOUND,
        message: `${provider} connection not found.`,
      });
    }
    const token = this.decryptStoredToken(
      connection.encryptedToken,
      this.connectionAad(connection.userId, connection.portfolioId, provider),
    );
    return { connection, token };
  }

  private async deleteConnection(
    userId: string,
    provider: BrokerProvider,
  ): Promise<void> {
    this.assertConfigured();
    const portfolioId = await this.portfolio.getDefaultPortfolioId(userId);
    const existing = await this.prisma.brokerConnection.findFirst({
      where: { userId, portfolioId, provider },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException({
        errorCode: BrokerSyncError.CONNECTION_NOT_FOUND,
        message: `${provider} connection not found.`,
      });
    }
    await this.prisma.brokerConnection.delete({ where: { id: existing.id } });
  }

  private assertConfigured(): void {
    if (!this.cipher.isConfigured()) {
      throw new ServiceUnavailableException({
        errorCode: BrokerSyncError.BROKER_SYNC_NOT_CONFIGURED,
        message: 'Broker sync credential encryption is not configured.',
      });
    }
  }

  private connectionAad(
    userId: string,
    portfolioId: string,
    provider: BrokerProvider,
  ): string {
    return `${userId}:${portfolioId}:${provider}`;
  }

  private validateAndDerivePublicKey(privateKeyPem: string): string {
    try {
      validateFutuPrivateKeyPem(privateKeyPem);
      return derivePublicKeyPem(privateKeyPem);
    } catch (error) {
      if (error instanceof FutuPrivateKeyError) {
        throw new HttpException(
          {
            errorCode: BrokerSyncError.INVALID_PRIVATE_KEY,
            message: error.message,
          },
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }
      throw error;
    }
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
      // Never return 401 for a broker auth error; the web app treats 401 as an expired user JWT.
      switch (error.code) {
        case IbkrFlexError.TOKEN_EXPIRED:
        case IbkrFlexError.INVALID_QUERY_ID:
        case IbkrFlexError.STATEMENT_NOT_AVAILABLE:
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

  private mapFutuError(error: unknown): HttpException {
    if (error instanceof FutuApiError) {
      // Never return 401 for a broker auth error; the web app treats 401 as an expired user JWT.
      switch (error.code) {
        case FutuApiErrorCode.TOKEN_EXPIRED:
        case FutuApiErrorCode.INSUFFICIENT_PERMISSION:
        case FutuApiErrorCode.INVALID_PRIVATE_KEY:
        case FutuApiErrorCode.NO_AUTHORIZED_ACCOUNTS:
          return new HttpException(
            { errorCode: error.code, message: error.message },
            HttpStatus.UNPROCESSABLE_ENTITY,
          );
        case FutuApiErrorCode.RATE_LIMITED:
          return new HttpException(
            { errorCode: error.code, message: error.message },
            HttpStatus.TOO_MANY_REQUESTS,
          );
        default:
          return new ServiceUnavailableException({
            errorCode: BrokerSyncError.UPSTREAM_UNAVAILABLE,
            message: error.message,
          });
      }
    }
    return new ServiceUnavailableException({
      errorCode: BrokerSyncError.UPSTREAM_UNAVAILABLE,
      message: 'Failed to reach Futu OpenAPI.',
    });
  }
}
