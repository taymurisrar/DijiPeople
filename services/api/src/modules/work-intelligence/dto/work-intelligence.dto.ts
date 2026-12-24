import { Transform, Type } from 'class-transformer';
import {
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsUUID,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { MAX_RATE_PER_HOUR } from '../labor-rate-math';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
export const LABOR_RATE_KINDS = ['COST', 'BILLABLE'] as const;

export class UtilizationQueryDto {
  @IsDateString()
  from!: string;

  @IsDateString()
  to!: string;

  @IsOptional()
  @IsUUID()
  teamId?: string;

  @IsOptional()
  @IsUUID()
  employeeId?: string;
}

export class UtilizationSourcesQueryDto {
  @IsDateString()
  from!: string;

  @IsDateString()
  to!: string;
}

export class ListLaborRatesDto {
  @IsOptional()
  @IsUUID()
  employeeId?: string;

  @IsOptional()
  @IsIn(LABOR_RATE_KINDS as unknown as string[])
  kind?: (typeof LABOR_RATE_KINDS)[number];
}

export class CreateLaborRateDto {
  @IsUUID()
  employeeId!: string;

  @IsIn(LABOR_RATE_KINDS as unknown as string[])
  kind!: (typeof LABOR_RATE_KINDS)[number];

  /** Per hour. Greater than zero and bounded; at most four decimal places. */
  @Type(() => Number)
  @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 4 })
  @Min(0.0001)
  @Max(MAX_RATE_PER_HOUR)
  amount!: number;

  /** ISO 4217 alphabetic code, upper case. */
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @Matches(/^[A-Z]{3}$/)
  currency!: string;

  /** Inclusive calendar date, YYYY-MM-DD. */
  @Matches(DATE_ONLY)
  effectiveFrom!: string;

  @IsOptional()
  @Matches(DATE_ONLY)
  effectiveTo?: string;
}

export class EndLaborRateDto {
  @Matches(DATE_ONLY)
  effectiveTo!: string;
}

export class LaborCostQueryDto {
  @IsDateString()
  from!: string;

  @IsDateString()
  to!: string;
}

export class ProjectBudgetQueryDto {
  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;
}

export class ProjectForecastQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(366)
  horizonDays?: number;

  @IsOptional()
  @IsDateString()
  asOf?: string;
}
