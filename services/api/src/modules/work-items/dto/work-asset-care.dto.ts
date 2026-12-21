import { Transform, Type } from 'class-transformer';
import {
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

/*
 * DP-MASTER WP-14.S5. Bodies for maintenance schedules and loss/damage reports. Unknown
 * fields are a 400, so a caller cannot name a status, an incident, a tenant or an author.
 */
const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export const MAINTENANCE_TYPES = [
  'PREVENTIVE',
  'CORRECTIVE',
  'INSPECTION',
] as const;
export const REPORT_KINDS = ['LOSS', 'DAMAGE'] as const;
export const REPORT_SEVERITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const;
export const REPORT_OUTCOMES = [
  'REPAIRED',
  'RECOVERED',
  'REPLACED',
  'WRITTEN_OFF',
  'NO_ACTION',
] as const;

export class CreateMaintenanceScheduleDto {
  @IsUUID()
  assetId!: string;

  @IsIn(MAINTENANCE_TYPES)
  type!: (typeof MAINTENANCE_TYPES)[number];

  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(120)
  title!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(3650)
  intervalDays!: number;

  /** The first due date (a date, not a time). */
  @IsDateString({ strict: true })
  firstDueOn!: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(90)
  leadDays?: number;
}

export class UpdateMaintenanceScheduleDto {
  @Type(() => Number)
  @IsInt()
  @Min(0)
  expectedVersion!: number;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(120)
  title?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(3650)
  intervalDays?: number;

  @IsOptional()
  @IsDateString({ strict: true })
  nextDueOn?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(90)
  leadDays?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class ListMaintenanceSchedulesDto {
  @IsOptional()
  @IsUUID()
  assetId?: string;

  @IsOptional()
  @IsIn(['true', 'false'])
  active?: 'true' | 'false';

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

export class CreateAssetReportDto {
  @IsUUID()
  assetId!: string;

  @IsIn(REPORT_KINDS)
  kind!: (typeof REPORT_KINDS)[number];

  @IsIn(REPORT_SEVERITIES)
  severity!: (typeof REPORT_SEVERITIES)[number];

  @Transform(trim)
  @IsString()
  @MinLength(10)
  @MaxLength(2000)
  description!: string;

  /** The day it happened (a date, not a time); never in the future. */
  @IsDateString({ strict: true })
  occurredOn!: string;
}

export class CloseAssetReportDto {
  @Type(() => Number)
  @IsInt()
  @Min(0)
  expectedVersion!: number;

  @IsIn(REPORT_OUTCOMES)
  outcome!: (typeof REPORT_OUTCOMES)[number];

  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  note!: string;
}

export class ListAssetReportsDto {
  @IsOptional()
  @IsUUID()
  assetId?: string;

  @IsOptional()
  @IsIn(['OPEN', 'CLOSED'])
  status?: 'OPEN' | 'CLOSED';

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
