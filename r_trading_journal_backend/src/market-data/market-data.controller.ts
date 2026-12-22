import {
  BadRequestException,
  Controller,
  Get,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';
import { isUUID } from 'class-validator';
import {
  ApiTags,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiExtraModels,
  ApiBearerAuth,
} from '@nestjs/swagger';
import { MarketDataService } from './market-data.service';
import { StockTickerData, CryptoTickerData } from './dto/ticker-data.dto';
import { SymbolInfoDto } from './dto/symbol-info.dto';
import { FXRateResponseDto } from './dto/fx-rate-response.dto';
import { StockSymbolSearchResponseDto } from './dto/stock-symbol-search.dto';
import { Throttle, seconds } from '@nestjs/throttler';
import { JwtOrApiTokenGuard } from '../api-tokens/guards/jwt-or-api-token.guard';
import { AllowApiToken } from '../api-tokens/decorators/allow-api-token.decorator';
import { UserThrottlerGuard } from '../common/guards/user-throttler.guard';
import { isLookupSymbol } from './on-demand-quote';

/**
 * Per-user budget of the two on-demand quote routes, each route
 * counted on its own. A lookup of an asset nobody holds costs one provider
 * call, so one account must not be able to walk the whole symbol list.
 * Normal use is one lookup per ticker picked in a form.
 *
 * This bounds ONE account. It does not protect the providers' app-wide
 * budgets from many accounts at once — the Finnhub limiter does that for US
 * stocks (it fails closed), and nothing does for Yahoo or the crypto
 * providers (accepted).
 *
 * BOTH registered windows are set: the guard applies every registered
 * throttler, and one left out would keep its global default (`sustained` =
 * 5 per 15 min), far too low for a form.
 */
export const ON_DEMAND_QUOTE_THROTTLE = {
  short: { ttl: seconds(60), limit: 15 },
  sustained: { ttl: seconds(15 * 60), limit: 90 },
};

const QUOTE_UNAVAILABLE_RESPONSES = [
  { status: 400, description: 'The symbol or asset id is not a valid one' },
  { status: 429, description: 'Too many lookups by this user' },
  {
    status: 503,
    description:
      'No price right now (PRICE_DATA_UNAVAILABLE / FINNHUB_RATE_LIMITED). Never an older price.',
  },
] as const;

@ApiTags('market-data')
@Controller('market')
@UseGuards(JwtOrApiTokenGuard)
@ApiBearerAuth('JWT-auth')
@ApiExtraModels(StockTickerData, CryptoTickerData)
export class MarketDataController {
  constructor(private readonly marketDataService: MarketDataService) {}

  @Get('ticker/stock/:ticker')
  @AllowApiToken('market:read')
  // UserThrottlerGuard keys on req.user.id, so it must run after the
  // controller-level JwtOrApiTokenGuard (which it does: class guards run first).
  @UseGuards(UserThrottlerGuard)
  @Throttle(ON_DEMAND_QUOTE_THROTTLE)
  @ApiOperation({ summary: 'Get comprehensive data for a stock ticker' })
  @ApiParam({
    name: 'ticker',
    example: 'AAPL',
    description: 'Stock ticker symbol',
  })
  @ApiResponse({
    status: 200,
    description:
      'Returns comprehensive stock data including open, high, low, price, volume, change',
    type: StockTickerData,
  })
  @ApiResponse({ status: 404, description: 'No stock has this symbol' })
  @ApiResponse(QUOTE_UNAVAILABLE_RESPONSES[0])
  @ApiResponse(QUOTE_UNAVAILABLE_RESPONSES[1])
  @ApiResponse(QUOTE_UNAVAILABLE_RESPONSES[2])
  async getStockTicker(
    @Param('ticker') ticker: string,
  ): Promise<StockTickerData> {
    if (!isLookupSymbol(ticker)) {
      throw new BadRequestException({
        errorCode: 'INVALID_SYMBOL',
        message: 'This is not a valid symbol.',
      });
    }
    return this.marketDataService.getStockTickerData(ticker.toUpperCase());
  }

  @Get('ticker/crypto/:ticker')
  @AllowApiToken('market:read')
  // UserThrottlerGuard keys on req.user.id, so it must run after the
  // controller-level JwtOrApiTokenGuard (which it does: class guards run first).
  @UseGuards(UserThrottlerGuard)
  @Throttle(ON_DEMAND_QUOTE_THROTTLE)
  @ApiOperation({ summary: 'Get comprehensive data for a cryptocurrency' })
  @ApiParam({
    name: 'ticker',
    example: 'BTC',
    description: 'Cryptocurrency symbol',
  })
  @ApiResponse({
    status: 200,
    description: 'Returns crypto data including price, bid, ask, and name',
    type: CryptoTickerData,
  })
  @ApiResponse(QUOTE_UNAVAILABLE_RESPONSES[0])
  @ApiResponse(QUOTE_UNAVAILABLE_RESPONSES[1])
  @ApiResponse(QUOTE_UNAVAILABLE_RESPONSES[2])
  async getCryptoTicker(
    @Param('ticker') ticker: string,
    @Query('cryptoAssetId') cryptoAssetId: string,
  ): Promise<CryptoTickerData> {
    // An asset id is always one of our own UUIDs (see the CryptoAsset comment in schema.prisma). Checked here so a
    // made-up value never reaches Redis or the database. A missing id keeps
    // its own error, raised by the service.
    if (!isLookupSymbol(ticker) || (cryptoAssetId && !isUUID(cryptoAssetId))) {
      throw new BadRequestException({
        errorCode: 'INVALID_SYMBOL',
        message: 'This is not a valid symbol or asset id.',
      });
    }
    return this.marketDataService.getCryptoTickerData(
      ticker.toUpperCase(),
      cryptoAssetId,
    );
  }

  @Get('exchange/:ticker')
  @ApiOperation({
    summary: 'Get exchange and currency info for a stock ticker',
  })
  @ApiParam({
    name: 'ticker',
    example: 'AAPL',
    description: 'Stock ticker symbol',
  })
  @ApiResponse({
    status: 200,
    description:
      'Returns exchange and currency for the ticker (cached in Redis)',
    type: SymbolInfoDto,
  })
  async getExchangeInfo(
    @Param('ticker') ticker: string,
  ): Promise<SymbolInfoDto> {
    return this.marketDataService.getSymbolInfo(ticker);
  }

  @Get('stock-search')
  @AllowApiToken('market:read')
  @ApiOperation({
    summary: 'Search Finnhub for stock symbols, filtered to known exchanges',
  })
  @ApiQuery({
    name: 'q',
    required: true,
    description: 'Symbol query (case-insensitive, e.g. AAPL, BMW, 2330)',
    example: 'AAPL',
  })
  @ApiResponse({
    status: 200,
    description:
      'Returns matching common-stock symbols whose exchange is in our table. Cached 24h.',
    type: StockSymbolSearchResponseDto,
  })
  async searchStockSymbols(
    @Query('q') query: string,
  ): Promise<StockSymbolSearchResponseDto> {
    // The interactive endpoint uses the `interactive` lane: it consumes a
    // reserved slot and degrades to the local StockAsset master if Finnhub is
    // unavailable, so a transient rate limit never hard-fails the user.
    return this.marketDataService.searchStockSymbols(query ?? '', {
      lane: 'interactive',
    });
  }

  @Get('fx-rates')
  @AllowApiToken('market:read')
  @ApiOperation({
    summary: 'Get FX rates for all currencies relative to a base currency',
  })
  @ApiQuery({
    name: 'base',
    required: true,
    description: 'Base currency code (ISO 4217)',
    example: 'TWD',
  })
  @ApiResponse({
    status: 200,
    description:
      'Returns rates in "multiply to convert" convention: rates[X] = how many base per 1 X',
    type: FXRateResponseDto,
  })
  async getFXRates(
    @Query('base') baseCurrency: string,
  ): Promise<FXRateResponseDto> {
    return this.marketDataService.getFXRates(baseCurrency);
  }

  @Get('coins')
  @AllowApiToken('market:read')
  @ApiOperation({
    summary: 'Get crypto asset list for client-side search',
  })
  @ApiResponse({
    status: 200,
    description:
      'Returns crypto assets with internal id, symbol (uppercase), and name. CoinGecko currently populates the list and provider mappings.',
    schema: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: {
            type: 'string',
            example: 'crypto_5bd9e24dd56f254b30c61e4692b8a77d',
          },
          symbol: { type: 'string', example: 'BTC' },
          name: { type: 'string', example: 'Bitcoin' },
          marketCapRank: { type: 'number', nullable: true, example: 1 },
          imageUrl: {
            type: 'string',
            nullable: true,
            example:
              'https://assets.coingecko.com/coins/images/1/large/bitcoin.png',
          },
        },
      },
    },
  })
  async getCoins() {
    return this.marketDataService.getCoinList();
  }
}
