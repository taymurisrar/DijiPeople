import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import {
  Permissions,
  RequirePermission,
} from '../../common/decorators/permissions.decorator';
import { RequireEntitlement } from '../../common/decorators/require-entitlement.decorator';
import { ENTITY_KEYS } from '../../common/constants/rbac-matrix';
import { TENANT_FEATURE_KEYS } from '../../common/constants/tenant-features';
import { EntitlementGuard } from '../../common/guards/entitlement.guard';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import {
  CreateLaborRateDto,
  EndLaborRateDto,
  ListLaborRatesDto,
} from './dto/work-intelligence.dto';
import { LaborRatesService } from './labor-rates.service';

/*
 * Confidential internal cost and billable rates (WP-15.S1, ADR-0032:
 * work-intelligence, Enterprise only). Held by HR, the CEO (read) and the
 * administrators; no other role reaches any route here.
 */
@Controller('labor-rates')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_INTELLIGENCE)
export class LaborRatesController {
  constructor(private readonly service: LaborRatesService) {}

  @Get()
  @Permissions('labor-rates.read')
  @RequirePermission(ENTITY_KEYS.LABOR_RATES, 'read')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListLaborRatesDto,
  ) {
    return this.service.list(user, query);
  }

  @Post()
  @Permissions('labor-rates.manage')
  @RequirePermission(ENTITY_KEYS.LABOR_RATES, 'manage')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateLaborRateDto,
  ) {
    return this.service.create(user, dto);
  }

  @Post(':id/end')
  @Permissions('labor-rates.manage')
  @RequirePermission(ENTITY_KEYS.LABOR_RATES, 'manage')
  end(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: EndLaborRateDto,
  ) {
    return this.service.end(user, id, dto);
  }
}
