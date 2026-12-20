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
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
const bool = ({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export const ASSIGNMENT_STATUSES = [
  'ASSIGNED',
  'IN_PROGRESS',
  'SUBMITTED',
  'COMPLETED',
  'CANCELLED',
] as const;

export class ListTrainingAssignmentsDto {
  @IsOptional()
  @IsIn(ASSIGNMENT_STATUSES)
  status?: (typeof ASSIGNMENT_STATUSES)[number];

  @IsOptional()
  @Transform(bool)
  @IsBoolean()
  overdue?: boolean;

  @IsOptional()
  @Transform(bool)
  @IsBoolean()
  mandatory?: boolean;

  @IsOptional()
  @IsUUID()
  courseId?: string;

  @IsOptional()
  @IsUUID()
  employeeId?: string;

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

export class AssignTrainingDto {
  @IsUUID()
  courseId!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  employeeIds!: string[];

  @IsOptional()
  @Matches(DAY)
  dueOn?: string;

  @IsOptional()
  @IsBoolean()
  isMandatory?: boolean;

  @IsOptional()
  @IsBoolean()
  countsAsWorkTime?: boolean;

  @IsOptional()
  @IsBoolean()
  requiresApproval?: boolean;
}

export class CompleteContentDto {
  @IsUUID()
  contentItemId!: string;
}

export class SubmitTrainingDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(2000)
  evidenceNote?: string;

  @IsOptional()
  @IsUUID()
  evidenceDocumentId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1440)
  claimedMinutes?: number;
}

export class RejectTrainingDto {
  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  reason!: string;
}

export class CreateTrainingRuleDto {
  @IsUUID()
  courseId!: string;

  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  roleKeys?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID('all', { each: true })
  levelIds?: string[];

  @IsOptional()
  @Matches(DAY)
  onlyJoinersFrom?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(365)
  dueInDays?: number;

  @IsOptional()
  @IsBoolean()
  isMandatory?: boolean;

  @IsOptional()
  @IsBoolean()
  countsAsWorkTime?: boolean;

  @IsOptional()
  @IsBoolean()
  requiresApproval?: boolean;
}

export class UpdateTrainingRuleDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  roleKeys?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID('all', { each: true })
  levelIds?: string[];

  @IsOptional()
  @Matches(DAY)
  onlyJoinersFrom?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(365)
  dueInDays?: number;

  @IsOptional()
  @IsBoolean()
  isMandatory?: boolean;

  @IsOptional()
  @IsBoolean()
  countsAsWorkTime?: boolean;

  @IsOptional()
  @IsBoolean()
  requiresApproval?: boolean;
}

export class ListTrainingRulesDto {
  @IsOptional()
  @Transform(bool)
  @IsBoolean()
  includeInactive?: boolean;
}
