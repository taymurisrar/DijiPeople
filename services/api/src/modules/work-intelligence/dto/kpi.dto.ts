import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  KPI_AGGREGATIONS,
  KPI_DIRECTIONS,
  KPI_FREQUENCIES,
  KPI_SENSITIVITIES,
  KPI_SOURCE_KINDS,
  KPI_UNITS,
  MAX_KPI_DESCRIPTION,
  MAX_KPI_EVIDENCE,
  MAX_KPI_NAME,
  MAX_SAMPLE_SIZE,
} from '../kpi-rules';
import { EXPRESSION_LIMITS } from '../../../common/expression';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
const bool = ({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The fields of one version; every one optional so a draft can be saved half-finished. */
export class KpiVersionFieldsDto {
  @IsOptional()
  @IsIn([...KPI_SOURCE_KINDS])
  sourceKind?: (typeof KPI_SOURCE_KINDS)[number];

  @IsOptional()
  @IsString()
  @MaxLength(EXPRESSION_LIMITS.maxSourceLength)
  expression?: string;

  @IsOptional()
  @IsIn([...KPI_UNITS])
  unit?: (typeof KPI_UNITS)[number];

  @IsOptional()
  @IsIn([...KPI_AGGREGATIONS])
  aggregation?: (typeof KPI_AGGREGATIONS)[number];

  @IsOptional()
  @IsIn([...KPI_DIRECTIONS])
  direction?: (typeof KPI_DIRECTIONS)[number];

  @IsOptional()
  @IsIn([...KPI_FREQUENCIES])
  frequency?: (typeof KPI_FREQUENCIES)[number];

  @IsOptional()
  @Matches(DAY, { message: 'Use a date as YYYY-MM-DD.' })
  effectiveFrom?: string;

  @IsOptional()
  @Matches(DAY, { message: 'Use a date as YYYY-MM-DD.' })
  effectiveTo?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_SAMPLE_SIZE)
  minSampleSize?: number;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(MAX_KPI_EVIDENCE)
  evidenceNote?: string;
}

export class ListKpiDto {
  @IsOptional()
  @Transform(bool)
  @IsBoolean()
  includeArchived?: boolean;
}

export class CreateKpiDto extends KpiVersionFieldsDto {
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(MAX_KPI_NAME)
  name!: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(MAX_KPI_DESCRIPTION)
  description?: string;

  @IsOptional()
  @IsIn([...KPI_SENSITIVITIES])
  sensitivity?: (typeof KPI_SENSITIVITIES)[number];
}

export class UpdateKpiDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(MAX_KPI_NAME)
  name?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(MAX_KPI_DESCRIPTION)
  description?: string;
}

export class CheckFormulaDto {
  @IsString()
  @MaxLength(EXPRESSION_LIMITS.maxSourceLength)
  expression!: string;

  @IsOptional()
  @IsIn([...KPI_UNITS])
  unit?: (typeof KPI_UNITS)[number];
}

export class PreviewKpiDto {
  /** The version to evaluate; the open draft, else the published one, when omitted. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  version?: number;

  /** Sample values by allow-listed metric key. Nothing is read from tenant data. */
  @IsObject()
  inputs!: Record<string, string | number | null>;
}
