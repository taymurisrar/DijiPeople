import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { Public } from '../../common/decorators/public.decorator';
import { RequireEntitlement } from '../../common/decorators/require-entitlement.decorator';
import { TENANT_FEATURE_KEYS } from '../../common/constants/tenant-features';
import { EntitlementGuard } from '../../common/guards/entitlement.guard';
import { PublicRateLimitGuard } from '../../common/guards/public-rate-limit.guard';
import { AccessProvisioningService } from './access-provisioning.service';
import { ProvisioningCallbackDto } from './dto/access-provisioning.dto';

/*
 * The provider's signed confirmation. The one unauthenticated route of the module: it has no
 * session, so it is rate limited like every public write, answers every authentication
 * failure with the same 401, and derives the tenant from the credential, never from the body.
 */
@UseGuards(PublicRateLimitGuard, EntitlementGuard)
@RequireEntitlement(TENANT_FEATURE_KEYS.WORK_MANAGEMENT)
@Controller('public/access-provisioning')
export class AccessProvisioningCallbackController {
  constructor(private readonly service: AccessProvisioningService) {}

  @Public()
  @Post('callback')
  @HttpCode(200)
  callback(@Body() dto: ProvisioningCallbackDto) {
    return this.service.callback(dto);
  }
}
