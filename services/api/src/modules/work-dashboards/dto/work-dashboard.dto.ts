import { IsIn, IsOptional } from 'class-validator';
import { DASHBOARD_ROLES, type DashboardRole } from '../dashboard-tiles';

export class DashboardQueryDto {
  /** Omitted: the highest view the caller's reach allows. */
  @IsOptional()
  @IsIn(DASHBOARD_ROLES as unknown as string[])
  role?: DashboardRole;
}
