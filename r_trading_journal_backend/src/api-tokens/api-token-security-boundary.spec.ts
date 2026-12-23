import { MODULE_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import type { DynamicModule, Type } from '@nestjs/common';
import { UserThrottlerGuard } from '../common/guards/user-throttler.guard';
import { AppModule } from '../app.module';
import { isApiTokenScope, type ApiTokenScope } from './api-token-scopes';
import { ALLOW_API_TOKEN_KEY } from './decorators/allow-api-token.decorator';
import { JwtOrApiTokenGuard } from './guards/jwt-or-api-token.guard';

/**
 * Exhaustive allowlist of EVERY route in the application permitted to accept
 * personal API tokens, paired with its required scope.
 *
 * The test below walks the entire `AppModule` import graph so ANY route added
 * with `@AllowApiToken` — or ANY sensitive route (`auth/*`, `admin/*`,
 * `PUT /user/settings`, `llm/*`, `import/*`, `bulk-delete`, `debug/nuke-all`,
 * `market/exchange/:ticker`) accidentally opted in — fails CI immediately.
 */
const EXPECTED_API_TOKEN_ROUTES: Readonly<Record<string, ApiTokenScope>> = {
  // Portfolio & read-only settings
  'PortfolioController.getNav': 'portfolio:read',
  'PortfolioController.getNavHistory': 'portfolio:read',
  'UserSettingsController.getSettings': 'portfolio:read',

  // Export
  'ExportController.exportTransactions': 'export:read',
  'ExportController.exportPerformance': 'export:read',

  // Market data (excludes unused/unthrottled `getExchangeInfo`)
  'MarketDataController.getStockTicker': 'market:read',
  'MarketDataController.getCryptoTicker': 'market:read',
  'MarketDataController.searchStockSymbols': 'market:read',
  'MarketDataController.getFXRates': 'market:read',
  'MarketDataController.getCoins': 'market:read',
  'BenchmarkHistoryController.getBenchmarkHistory': 'market:read',

  // Positions (excludes `bulkDelete` and `nukeAll`)
  'PositionsController.findOpen': 'portfolio:read',
  'PositionsController.findClosed': 'portfolio:read',
  'PositionsController.create': 'journal:write',
  'PositionsController.update': 'journal:write',
  'PositionsController.updateManualPrice': 'journal:write',
  'PositionsController.delete': 'journal:write',

  // Transactions (excludes `bulkDelete`)
  'TransactionsController.findAll': 'portfolio:read',
  'TransactionsController.findByPositionId': 'portfolio:read',
  'TransactionsController.create': 'journal:write',
  'TransactionsController.update': 'journal:write',
  'TransactionsController.delete': 'journal:write',

  // Cashflows (excludes `bulkDelete`)
  'CashflowsController.findAll': 'portfolio:read',
  'CashflowsController.create': 'journal:write',
  'CashflowsController.update': 'journal:write',
  'CashflowsController.delete': 'journal:write',

  // FX Conversions (excludes `bulkDelete`)
  'FxConversionsController.findAll': 'portfolio:read',
  'FxConversionsController.create': 'journal:write',
  'FxConversionsController.update': 'journal:write',
  'FxConversionsController.delete': 'journal:write',

  // Tags
  'TagsController.findAll': 'portfolio:read',
  'TagsController.create': 'journal:write',
  'TagsController.update': 'journal:write',
  'TagsController.delete': 'journal:write',

  // Recurring Cashflows
  'RecurringCashflowsController.findAll': 'portfolio:read',
  'RecurringCashflowsController.create': 'journal:write',
  'RecurringCashflowsController.update': 'journal:write',
  'RecurringCashflowsController.delete': 'journal:write',
  'RecurringCashflowsController.regenerate': 'journal:write',

  // Recurring FX Conversions
  'RecurringFxConversionsController.findAll': 'portfolio:read',
  'RecurringFxConversionsController.create': 'journal:write',
  'RecurringFxConversionsController.update': 'journal:write',
  'RecurringFxConversionsController.delete': 'journal:write',
  'RecurringFxConversionsController.regenerate': 'journal:write',

  // Broker Sync (excludes `BrokerConnectionController` — broker credential routes stay JWT-only)
  'BrokerSyncController.triggerSync': 'broker:sync',
  'BrokerSyncController.triggerFutuSync': 'broker:sync',
  'BrokerSyncController.listRuns': 'broker:sync',
  'BrokerSyncController.listPending': 'broker:sync',
  'BrokerSyncController.updatePending': 'broker:sync',
  'BrokerSyncController.approvePending': 'broker:sync',
  'BrokerSyncController.dismissPending': 'broker:sync',
  'BrokerSyncController.restorePending': 'broker:sync',
};

function isDynamicModule(mod: unknown): mod is DynamicModule {
  return (
    typeof mod === 'object' &&
    mod !== null &&
    'module' in mod &&
    typeof (mod as DynamicModule).module === 'function'
  );
}

function isForwardRef(mod: unknown): mod is { forwardRef: () => unknown } {
  return (
    typeof mod === 'object' &&
    mod !== null &&
    'forwardRef' in mod &&
    typeof (mod as { forwardRef?: unknown }).forwardRef === 'function'
  );
}

function collectFromModuleRef(
  modRef: unknown,
  visited: Set<Type<unknown>>,
  controllers: Set<Type<unknown>>,
): void {
  if (isForwardRef(modRef)) {
    collectFromModuleRef(modRef.forwardRef(), visited, controllers);
    return;
  }

  if (isDynamicModule(modRef)) {
    for (const ctrl of modRef.controllers ?? []) {
      controllers.add(ctrl);
    }
    collectFromModuleRef(modRef.module, visited, controllers);
    for (const nested of modRef.imports ?? []) {
      collectFromModuleRef(nested, visited, controllers);
    }
    return;
  }

  if (typeof modRef !== 'function') {
    return;
  }

  const rootModule = modRef as Type<unknown>;
  if (visited.has(rootModule)) {
    return;
  }
  visited.add(rootModule);

  const ownControllers =
    (Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, rootModule) as
      | Type<unknown>[]
      | undefined) ?? [];
  for (const ctrl of ownControllers) {
    controllers.add(ctrl);
  }

  const imports =
    (Reflect.getMetadata(MODULE_METADATA.IMPORTS, rootModule) as
      | unknown[]
      | undefined) ?? [];
  for (const imp of imports) {
    collectFromModuleRef(imp, visited, controllers);
  }
}

function collectControllers(rootModule: Type<unknown>): Set<Type<unknown>> {
  const visited = new Set<Type<unknown>>();
  const controllers = new Set<Type<unknown>>();
  collectFromModuleRef(rootModule, visited, controllers);
  return controllers;
}

describe('API token security boundary (exhaustive AppModule audit)', () => {
  const controllers = [...collectControllers(AppModule)];

  it('discovers all application controllers including blocked security-critical ones', () => {
    const names = controllers.map((c) => c.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'AuthController',
        'AdminController',
        'UserSettingsController',
        'LlmController',
        'ImportController',
        'ImportAiController',
        'SupportController',
        'RoadmapController',
        'NotificationsController',
        'PortfolioController',
        'ExportController',
        'PositionsController',
        'TransactionsController',
        'CashflowsController',
        'FxConversionsController',
        'TagsController',
        'RecurringCashflowsController',
        'RecurringFxConversionsController',
        'MarketDataController',
        'BenchmarkHistoryController',
        'BrokerConnectionController',
        'BrokerSyncController',
      ]),
    );
  });

  it('matches the exact allowlist of @AllowApiToken routes with valid scopes and JwtOrApiTokenGuard', () => {
    const actual: Record<string, ApiTokenScope> = {};

    for (const ctrl of controllers) {
      // Class-level @AllowApiToken is forbidden (must always be per-handler).
      expect(Reflect.getMetadata(ALLOW_API_TOKEN_KEY, ctrl)).toBeUndefined();

      const classGuards =
        (Reflect.getMetadata('__guards__', ctrl) as unknown[] | undefined) ??
        [];
      const proto = ctrl.prototype as Record<string, unknown>;
      for (const prop of Object.getOwnPropertyNames(proto)) {
        if (prop === 'constructor') continue;
        const handler = proto[prop];
        if (typeof handler !== 'function') continue;

        const scope = Reflect.getMetadata(ALLOW_API_TOKEN_KEY, handler) as
          | string
          | undefined;
        if (scope === undefined) continue;

        // Every opted-in method must actually be an HTTP route with a valid scope
        // and sit behind JwtOrApiTokenGuard.
        expect(Reflect.getMetadata(PATH_METADATA, handler)).toBeDefined();
        expect(isApiTokenScope(scope)).toBe(true);
        const methodGuards =
          (Reflect.getMetadata('__guards__', handler) as
            | unknown[]
            | undefined) ?? [];
        const effectiveGuards = [...classGuards, ...methodGuards];
        const authGuardIdx = effectiveGuards.indexOf(JwtOrApiTokenGuard);
        expect(authGuardIdx).toBeGreaterThanOrEqual(0);
        const throttlerIdx = effectiveGuards.indexOf(UserThrottlerGuard);
        if (throttlerIdx !== -1) {
          expect(authGuardIdx).toBeLessThan(throttlerIdx);
        }

        actual[`${ctrl.name}.${prop}`] = scope as ApiTokenScope;
      }
    }

    expect(actual).toEqual(EXPECTED_API_TOKEN_ROUTES);
  });

  it('keeps security-critical and destructive bulk routes strictly blocked from API tokens', () => {
    const byName = new Map(controllers.map((c) => [c.name, c]));

    const mustNotAllow: [string, string][] = [
      ['UserSettingsController', 'updateSettings'],
      ['PositionsController', 'bulkDelete'],
      ['PositionsController', 'nukeAll'],
      ['TransactionsController', 'bulkDelete'],
      ['CashflowsController', 'bulkDelete'],
      ['FxConversionsController', 'bulkDelete'],
      ['MarketDataController', 'getExchangeInfo'],
    ];

    for (const [ctrlName, method] of mustNotAllow) {
      const ctrl = byName.get(ctrlName);
      expect(ctrl).toBeDefined();
      const handler = (ctrl!.prototype as Record<string, unknown>)[method];
      expect(typeof handler).toBe('function');
      expect(
        Reflect.getMetadata(ALLOW_API_TOKEN_KEY, handler as object),
      ).toBeUndefined();
    }

    const jwtOnlyControllers = [
      'AuthController',
      'AdminController',
      'LlmController',
      'ImportController',
      'ImportAiController',
      'SupportController',
      'RoadmapController',
      'NotificationsController',
      'BrokerConnectionController',
    ];
    for (const ctrlName of jwtOnlyControllers) {
      const ctrl = byName.get(ctrlName);
      expect(ctrl).toBeDefined();
      const classGuards =
        (Reflect.getMetadata('__guards__', ctrl!) as unknown[] | undefined) ??
        [];
      expect(classGuards).not.toContain(JwtOrApiTokenGuard);

      const proto = ctrl!.prototype as Record<string, unknown>;
      for (const prop of Object.getOwnPropertyNames(proto)) {
        if (prop === 'constructor') continue;
        const handler = proto[prop];
        if (typeof handler !== 'function') continue;
        const methodGuards =
          (Reflect.getMetadata('__guards__', handler) as
            | unknown[]
            | undefined) ?? [];
        expect(methodGuards).not.toContain(JwtOrApiTokenGuard);
        expect(
          Reflect.getMetadata(ALLOW_API_TOKEN_KEY, handler),
        ).toBeUndefined();
      }
    }
  });
});
