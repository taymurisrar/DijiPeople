import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsUUID,
  Max,
  Min,
} from 'class-validator';

export const REQUIREMENT_TARGETS = [
  'EMPLOYEE_LEVEL',
  'JOB_TITLE',
  'WORK_PROFILE',
] as const;
export type RequirementTargetType = (typeof REQUIREMENT_TARGETS)[number];

const bool = ({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value;

export class ListSkillRequirementsDto {
  @IsOptional()
  @IsIn(REQUIREMENT_TARGETS as unknown as string[])
  targetType?: RequirementTargetType;

  @IsOptional()
  @IsUUID()
  targetId?: string;

  @IsOptional()
  @IsUUID()
  skillId?: string;

  @IsOptional()
  @Transform(bool)
  @IsBoolean()
  includeArchived?: boolean;
}

export class CreateSkillRequirementDto {
  @IsUUID()
  skillId!: string;

  @IsIn(REQUIREMENT_TARGETS as unknown as string[])
  targetType!: RequirementTargetType;

  @IsUUID()
  targetId!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10)
  minRank!: number;

  @IsOptional()
  @IsBoolean()
  isMandatory?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(365)
  graceDays?: number;
}

export class UpdateSkillRequirementDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10)
  minRank?: number;

  @IsOptional()
  @IsBoolean()
  isMandatory?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(365)
  graceDays?: number;
}

export class SkillMatrixQueryDto {
  @IsOptional()
  @IsUUID()
  employeeLevelId?: string;

  @IsOptional()
  @IsUUID()
  designationId?: string;

  @IsOptional()
  @IsUUID()
  teamId?: string;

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
