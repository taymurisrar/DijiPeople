import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import {
  CRITERION_RESULTS,
  QUALITY_OUTCOMES,
} from '../work-quality-math';

const KEY_PATTERN = /^[a-z][a-z0-9_-]{0,39}$/;
const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

// ---------------------------------------------------------------- rubrics

export class CreateQualityRubricDto {
  @Matches(KEY_PATTERN)
  key!: string;

  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  /** The first draft's definition; validated by the rubric rules, not by shape here. */
  @IsOptional()
  @IsObject()
  definition?: Record<string, unknown>;
}

export class UpdateQualityRubricDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateQualityRubricVersionDto {
  @IsObject()
  definition!: Record<string, unknown>;
}

export class ListQualityRubricsDto {
  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  activeOnly?: boolean;
}

// ------------------------------------------------------ defect categories

export class CreateDefectCategoryDto {
  @Matches(KEY_PATTERN)
  key!: string;

  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;
}

export class UpdateDefectCategoryDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

// -------------------------------------------------------- sampling plans

export class CreateSamplingPlanDto {
  @Matches(KEY_PATTERN)
  key!: string;

  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @IsUUID()
  rubricId!: string;

  @IsOptional()
  @IsString()
  @Matches(KEY_PATTERN)
  workTypeKey?: string;

  @IsOptional()
  @IsUUID()
  teamId?: string;

  @IsOptional()
  @IsUUID()
  queueId?: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  ratePercent!: number;
}

export class UpdateSamplingPlanDto {
  /** Compare-and-set: the version the editor was looking at. */
  @Type(() => Number)
  @IsInt()
  @Min(0)
  expectedVersion!: number;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsUUID()
  rubricId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  ratePercent?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class DrawSampleDto {
  @IsDateString()
  from!: string;

  @IsDateString()
  to!: string;
}

// ---------------------------------------------------------------- reviews

export class CreateAdHocReviewDto {
  @IsUUID()
  workItemId!: string;

  @IsUUID()
  rubricId!: string;
}

export class CriterionScoreDto {
  @Matches(KEY_PATTERN)
  key!: string;

  @IsIn(CRITERION_RESULTS as unknown as string[])
  result!: (typeof CRITERION_RESULTS)[number];
}

export class SubmitReviewDto {
  @Type(() => Number)
  @IsInt()
  @Min(0)
  expectedVersion!: number;

  @IsIn(QUALITY_OUTCOMES as unknown as string[])
  outcome!: (typeof QUALITY_OUTCOMES)[number];

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => CriterionScoreDto)
  results!: CriterionScoreDto[];

  @IsOptional()
  @Matches(KEY_PATTERN)
  defectCategoryKey?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(2000)
  note?: string;
}

export class WaiveReviewDto {
  @Type(() => Number)
  @IsInt()
  @Min(0)
  expectedVersion!: number;

  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}

export class ListReviewsDto {
  @IsOptional()
  @IsIn(['PENDING', 'REVIEWED', 'WAIVED'])
  status?: 'PENDING' | 'REVIEWED' | 'WAIVED';

  @IsOptional()
  @IsIn(QUALITY_OUTCOMES as unknown as string[])
  outcome?: (typeof QUALITY_OUTCOMES)[number];

  @IsOptional()
  @IsUUID()
  planId?: string;

  @IsOptional()
  @IsUUID()
  workItemId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class QualityMetricsDto {
  @IsDateString()
  from!: string;

  @IsDateString()
  to!: string;

  @IsOptional()
  @IsIn(['plan', 'rubric', 'workType', 'team'])
  groupBy?: 'plan' | 'rubric' | 'workType' | 'team';

  @IsOptional()
  @IsUUID()
  planId?: string;
}
