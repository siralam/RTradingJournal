import {
  Controller,
  Get,
  HttpException,
  HttpStatus,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PortfolioNavResponseDto } from './dto';

@ApiTags('portfolio')
@Controller('portfolio')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-auth')
export class PortfolioController {
  @Get('nav')
  @ApiOperation({
    summary: 'Get aggregated portfolio metrics in the user’s base currency',
  })
  @ApiResponse({
    status: 200,
    description: 'Portfolio metrics',
    type: PortfolioNavResponseDto,
  })
  getNav(): PortfolioNavResponseDto {
    // Implementation lands in Step 3 of the server-side aggregation refactor.
    throw new HttpException('Not implemented yet', HttpStatus.NOT_IMPLEMENTED);
  }
}
