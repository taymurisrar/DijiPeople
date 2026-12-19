import { Transform, Type } from 'class-transformer';
import {
  ValidateIf,
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { BLOCKER_CAUSES } from './work-blocker.dto';

export const DOWNTIME_KINDS = [
  'EQUIPMENT_FAILURE',
  'PLANNED_MAINTENANCE',
  'SYSTEM_OUTAGE',
  'UTILITY_OR_FACILITY',
  'OTHER',
] as const;

export class CreateDowntimeDto {
  /** A register asset. When set, the name and code are taken from it. */
  @IsOptional()
  @IsUUID()
  assetId?: string;

  /** Free text, required only when no register asset is chosen. */
  @ValidateIf((o: CreateDowntimeDto) => !o.assetId)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  assetName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  assetCode?: string;

  @IsIn(DOWNTIME_KINDS as unknown as string[])
  kind!: (typeof DOWNTIME_KINDS)[number];

  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  reason!: string;

  @IsDateString()
  startsAt!: string;

  /** Omitted while the outage is ongoing. */
  @IsOptional()
  @IsDateString()
  endsAt?: string;

  @IsOptional()
  @IsUUID()
  scheduleId?: string;

  @IsOptional()
  @IsUUID()
  shiftTemplateId?: string;

  /** People the outage stopped. Together with the work below, at least one person. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID('all', { each: true })
  employeeIds?: string[];

  /** Work the outage held up; the owner and contributors of each are affected. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID('all', { each: true })
  workItemIds?: string[];
}

/**
 * An employee's own report. No people and no work: it names the caller, and the service
 * ignores any attempt to name anyone else (the whitelist refuses the field outright).
 * It covers an outage that has ended, so a reviewed report never needs closing.
 */
export class ReportDowntimeDto {
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  assetName!: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  assetCode?: string;

  @IsIn(DOWNTIME_KINDS as unknown as string[])
  kind!: (typeof DOWNTIME_KINDS)[number];

  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  reason!: string;

  @IsDateString()
  startsAt!: string;

  @IsDateString()
  endsAt!: string;
}

export class ReviewDowntimeDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class RejectDowntimeDto {
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  note!: string;
}

export class UpdateDowntimeDto {
  /** Close an ongoing outage, or correct when it ended. */
  @IsOptional()
  @IsDateString()
  endsAt?: string;

  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  reason?: string;
}

export class SetDowntimeCauseDto {
  @IsIn(BLOCKER_CAUSES as unknown as string[])
  cause!: (typeof BLOCKER_CAUSES)[number];

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class VoidDowntimeDto {
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  reason!: string;
}

export class ListDowntimeDto {
  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  @IsOptional()
  @IsIn(['ACTIVE', 'VOIDED'])
  status?: 'ACTIVE' | 'VOIDED';

  @IsOptional()
  @IsIn(['PENDING_REVIEW', 'CONFIRMED', 'REJECTED'])
  reviewStatus?: 'PENDING_REVIEW' | 'CONFIRMED' | 'REJECTED';

  @IsOptional()
  @IsIn(DOWNTIME_KINDS as unknown as string[])
  kind?: (typeof DOWNTIME_KINDS)[number];

  @IsOptional()
  @IsUUID()
  scheduleId?: string;

  @IsOptional()
  @IsUUID()
  assetId?: string;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  ongoing?: boolean;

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

export class DowntimeSummaryDto {
  @IsDateString()
  from!: string;

  @IsDateString()
  to!: string;

  /** Also group the outage time by register asset. */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  byAsset?: boolean;
}
