import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const DIGEST_AUDIENCE_VALUES = [
  'EXECUTIVE',
  'MANAGER',
  'PROJECT',
  'CUSTOMER',
];
export const DIGEST_CADENCE_VALUES = [
  'DAILY',
  'WEEKLY',
  'MONTHLY',
  'EXCEPTION_ONLY',
];
export const DIGEST_CHANNEL_VALUES = ['IN_APP', 'EMAIL'];
export const DIGEST_STATUS_VALUES = [
  'PENDING_APPROVAL',
  'READY',
  'DELIVERED',
  'SUPPRESSED',
  'FAILED',
];

export class CreateDigestSubscriptionDto {
  @IsIn(DIGEST_AUDIENCE_VALUES)
  audience!: 'EXECUTIVE' | 'MANAGER' | 'PROJECT' | 'CUSTOMER';

  @IsIn(DIGEST_CADENCE_VALUES)
  cadence!: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'EXCEPTION_ONLY';

  @IsOptional()
  @IsIn(DIGEST_CHANNEL_VALUES)
  channel?: 'IN_APP' | 'EMAIL';

  @IsOptional()
  @IsUUID()
  projectId?: string;

  @IsOptional()
  @IsUUID()
  teamId?: string;

  @IsOptional()
  @IsUUID()
  customerId?: string;

  /** ISO weekdays 1..7; empty or absent means any day. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(7)
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(7, { each: true })
  sendWeekdays?: number[];

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1439)
  sendMinutes?: number;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;
}

export class UpdateDigestSubscriptionDto {
  @IsOptional()
  @IsIn(DIGEST_CADENCE_VALUES)
  cadence?: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'EXCEPTION_ONLY';

  @IsOptional()
  @IsIn(DIGEST_CHANNEL_VALUES)
  channel?: 'IN_APP' | 'EMAIL';

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(7)
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(7, { each: true })
  sendWeekdays?: number[];

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1439)
  sendMinutes?: number;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class ListDigestSubscriptionsDto {
  /** `managed` lists the subscriptions of people the caller may write for. */
  @IsOptional()
  @IsIn(['own', 'managed'])
  scope?: 'own' | 'managed';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  take?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  skip?: number;
}

export class ListDigestRunsDto {
  @IsOptional()
  @IsIn(['own', 'managed', 'approvals'])
  scope?: 'own' | 'managed' | 'approvals';

  @IsOptional()
  @IsIn(DIGEST_STATUS_VALUES)
  status?: 'PENDING_APPROVAL' | 'READY' | 'DELIVERED' | 'SUPPRESSED' | 'FAILED';

  @IsOptional()
  @IsUUID()
  subscriptionId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  take?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  skip?: number;
}

export class ApproveDigestRunDto {
  /** The hash of the exact content the approver read; a changed body is refused. */
  @IsString()
  @Matches(/^[0-9a-f]{64}$/)
  contentHash!: string;
}

export class GenerateDigestNowQueryDto {
  @IsUUID()
  subscriptionId!: string;
}
