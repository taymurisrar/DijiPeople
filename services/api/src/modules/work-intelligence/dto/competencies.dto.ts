import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import {
  MAX_COMPETENCY_DESCRIPTOR,
  MAX_COMPETENCY_LABEL,
  MAX_COMPETENCY_LEVELS,
  MIN_COMPETENCY_LEVELS,
} from '../competency-rules';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
const bool = ({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value;

export const COMPETENCY_TARGETS = ['EMPLOYEE_LEVEL', 'WORK_PROFILE'] as const;
export type CompetencyTarget = (typeof COMPETENCY_TARGETS)[number];

export class CompetencyLevelDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_COMPETENCY_LEVELS)
  rank!: number;

  @Transform(trim)
  @IsString()
  @MaxLength(MAX_COMPETENCY_LABEL)
  label!: string;

  @Transform(trim)
  @IsString()
  @MaxLength(MAX_COMPETENCY_DESCRIPTOR)
  descriptor!: string;
}

export class ListCompetenciesDto {
  @IsOptional()
  @Transform(bool)
  @IsBoolean()
  includeArchived?: boolean;
}

export class CreateCompetencyDto {
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  description?: string;

  @IsOptional()
  @IsUUID()
  skillId?: string;

  @IsArray()
  @ArrayMinSize(MIN_COMPETENCY_LEVELS)
  @ArrayMaxSize(MAX_COMPETENCY_LEVELS)
  @ValidateNested({ each: true })
  @Type(() => CompetencyLevelDto)
  levels!: CompetencyLevelDto[];
}

export class UpdateCompetencyDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  description?: string;

  /** Null clears the link to the catalogue skill. */
  @IsOptional()
  @IsUUID()
  skillId?: string | null;
}

export class PublishLevelsDto {
  @IsArray()
  @ArrayMinSize(MIN_COMPETENCY_LEVELS)
  @ArrayMaxSize(MAX_COMPETENCY_LEVELS)
  @ValidateNested({ each: true })
  @Type(() => CompetencyLevelDto)
  levels!: CompetencyLevelDto[];
}

export class ListProfilesDto {
  @IsOptional()
  @IsIn(COMPETENCY_TARGETS as unknown as string[])
  targetType?: CompetencyTarget;

  @IsOptional()
  @IsUUID()
  targetId?: string;

  @IsOptional()
  @IsUUID()
  competencyId?: string;

  @IsOptional()
  @Transform(bool)
  @IsBoolean()
  includeArchived?: boolean;
}

export class CreateProfileDto {
  @IsUUID()
  competencyId!: string;

  @IsIn(COMPETENCY_TARGETS as unknown as string[])
  targetType!: CompetencyTarget;

  @IsUUID()
  targetId!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_COMPETENCY_LEVELS)
  requiredRank!: number;
}

export class UpdateProfileDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_COMPETENCY_LEVELS)
  requiredRank!: number;
}

export class GapQueryDto {
  /** Omit for your own. A person outside your reach is not found. */
  @IsOptional()
  @IsUUID()
  employeeId?: string;
}
