import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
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

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
const bool = ({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value;

export const TRAINING_CONTENT_KINDS = [
  'DOCUMENT',
  'VIDEO_LINK',
  'EXTERNAL_LINK',
] as const;

export class ListTrainingCoursesDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  q?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(60)
  category?: string;

  @IsOptional()
  @Transform(bool)
  @IsBoolean()
  includeArchived?: boolean;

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

export class TrainingContentItemDto {
  @IsIn(TRAINING_CONTENT_KINDS)
  kind!: (typeof TRAINING_CONTENT_KINDS)[number];

  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  title!: string;

  @IsOptional()
  @IsUUID()
  documentId?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  url?: string;
}

export class TrainingSkillOutcomeDto {
  @IsUUID()
  skillId!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10)
  targetRank!: number;
}

export class TrainingAudienceDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(60, { each: true })
  roleKeys?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID('all', { each: true })
  levelIds?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID('all', { each: true })
  teamIds?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID('all', { each: true })
  locationIds?: string[];
}

export class UpdateTrainingDraftDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  title?: string;

  /** An empty string clears the summary. */
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  summary?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10080)
  durationMinutes?: number;

  @IsOptional()
  @ValidateNested()
  @Type(() => TrainingAudienceDto)
  audience?: TrainingAudienceDto;

  /** Replaces the whole ordered list when present. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => TrainingContentItemDto)
  content?: TrainingContentItemDto[];

  /** Replaces the whole list when present. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => TrainingSkillOutcomeDto)
  skillOutcomes?: TrainingSkillOutcomeDto[];
}

export class CreateTrainingCourseDto extends UpdateTrainingDraftDto {
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  declare title: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(60)
  category?: string;
}

export class UpdateTrainingCourseDto {
  /** An empty string clears the category. */
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(60)
  category?: string;
}
