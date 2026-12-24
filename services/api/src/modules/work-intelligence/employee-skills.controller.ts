import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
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
  CreateEmployeeSkillDto,
  ExpireEmployeeSkillDto,
  ListEmployeeSkillsDto,
  UpdateEmployeeSkillDto,
} from './dto/employee-skills.dto';
import { EmployeeSkillsService } from './employee-skills.service';

/*
 * Skills a person holds (WP-15.S2 residual). Reads follow employees.read and the
 * caller's own reach on people (an employee sees only their own); writes follow
 * employees.update and need reach above SELF, so nobody edits their own skills.
 */
@Controller('employee-skills')
@UseGuards(JwtAuthGuard, PermissionsGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_MANAGEMENT)
export class EmployeeSkillsController {
  constructor(private readonly service: EmployeeSkillsService) {}

  @Get()
  @Permissions('employees.read')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'read')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListEmployeeSkillsDto,
  ) {
    return this.service.list(user, query);
  }

  @Get('me')
  @Permissions('employees.read')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'read')
  mine(@CurrentUser() user: AuthenticatedUser) {
    return this.service.mine(user);
  }

  @Post()
  @Permissions('employees.update')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'write')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateEmployeeSkillDto,
  ) {
    return this.service.create(user, dto);
  }

  @Patch(':id')
  @Permissions('employees.update')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'write')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateEmployeeSkillDto,
  ) {
    return this.service.update(user, id, dto);
  }

  @Post(':id/verify')
  @Permissions('employees.update')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'write')
  verify(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.verify(user, id, false);
  }

  @Post(':id/revoke')
  @Permissions('employees.update')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'write')
  revoke(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.verify(user, id, true);
  }

  @Post(':id/expire')
  @Permissions('employees.update')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'write')
  expire(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: ExpireEmployeeSkillDto,
  ) {
    return this.service.expire(user, id, dto);
  }

  @Delete(':id')
  @Permissions('employees.update')
  @RequirePermission(ENTITY_KEYS.EMPLOYEES, 'write')
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.service.remove(user, id);
  }
}
