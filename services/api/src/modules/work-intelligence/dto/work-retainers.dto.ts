import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { MAX_RATE_PER_HOUR } from '../labor-rate-math';
import { MAX_INTERVAL_MONTHS } from '../retainer-math';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
export const RETAINER_PERIODS = [
  'MONTHLY',
  'QUARTERLY',
  'ANNUAL',
  'EVERY_N_MONTHS',
] as const;
export const RETAINER_CARRY_OVERS = [
  'NONE',
  'UNUSED_HOURS_ONE_PERIOD',
] as const;

const upper = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toUpperCase() : value;

export class RetainerAsOfQueryDto {
  /** A calendar date (YYYY-MM-DD) inside the period wanted; today when absent. */
  @IsOptional()
  @Matches(DATE_ONLY)
  asOf?: string;
}

export class CreateRetainerDto {
  @IsIn(RETAINER_PERIODS as unknown as string[])
  period!: (typeof RETAINER_PERIODS)[number];

  /** Required for EVERY_N_MONTHS; ignored otherwise. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_INTERVAL_MONTHS)
  intervalMonths?: number;

  /** The date the first period begins; every period is counted from it. */
  @Matches(DATE_ONLY)
  anchorDate!: string;

  /** Hours allowed per period. */
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(100_000)
  allocatedHours?: number;

  /** Value allowed per period; needs project-costs.manage. */
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(MAX_RATE_PER_HOUR * 100_000)
  allocatedValue?: number;

  @IsOptional()
  @Transform(upper)
  @Matches(/^[A-Z]{3}$/)
  currency?: string;

  /** The customer contract this retainer is billed under; a reference, <=120 chars. */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(120)
  contractReference?: string;

  @IsOptional()
  @IsIn(RETAINER_CARRY_OVERS as unknown as string[])
  carryOver?: (typeof RETAINER_CARRY_OVERS)[number];

  @Matches(DATE_ONLY)
  effectiveFrom!: string;

  @IsOptional()
  @Matches(DATE_ONLY)
  effectiveTo?: string;
}

export class UpdateRetainerDto {
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(100_000)
  allocatedHours?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(MAX_RATE_PER_HOUR * 100_000)
  allocatedValue?: number;

  @IsOptional()
  @Transform(upper)
  @Matches(/^[A-Z]{3}$/)
  currency?: string;

  /** The customer contract this retainer is billed under; a reference, <=120 chars. */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(120)
  contractReference?: string;

  @IsOptional()
  @IsIn(RETAINER_CARRY_OVERS as unknown as string[])
  carryOver?: (typeof RETAINER_CARRY_OVERS)[number];

  @IsOptional()
  @Matches(DATE_ONLY)
  effectiveTo?: string;
}
