import { Transform, Type } from 'class-transformer';
import {
  Allow,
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
import { AudienceDto } from '../announcements/announcement.dto';
import {
  MAX_OPTIONS,
  MAX_QUESTIONS,
  MIN_RESPONDENTS_CEILING,
  MIN_RESPONDENTS_FLOOR,
} from './survey-rules';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export const SURVEY_KINDS = ['SURVEY', 'PULSE'] as const;
export const ANONYMITY_MODES = ['ANONYMOUS', 'CONFIDENTIAL'] as const;
export const QUESTION_TYPES = ['SCALE', 'CHOICE', 'TEXT'] as const;

export class QuestionDto {
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(300)
  prompt!: string;

  @IsIn(QUESTION_TYPES)
  type!: (typeof QUESTION_TYPES)[number];

  @IsOptional()
  @IsBoolean()
  required?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_OPTIONS)
  @IsString({ each: true })
  @MaxLength(80, { each: true })
  options?: string[];
}

export class CreateSurveyDto {
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  title!: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  description?: string;

  @IsIn(SURVEY_KINDS)
  kind!: (typeof SURVEY_KINDS)[number];

  /** Chosen on purpose, never defaulted: the author must say whether identity is kept. */
  @IsIn(ANONYMITY_MODES)
  anonymity!: (typeof ANONYMITY_MODES)[number];

  @IsOptional()
  @IsBoolean()
  collectDepartment?: boolean;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => AudienceDto)
  audiences!: AudienceDto[];

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_QUESTIONS)
  @ValidateNested({ each: true })
  @Type(() => QuestionDto)
  questions!: QuestionDto[];
}

export class UpdateSurveyDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  title?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  description?: string;

  @IsOptional()
  @IsIn(SURVEY_KINDS)
  kind?: (typeof SURVEY_KINDS)[number];

  @IsOptional()
  @IsIn(ANONYMITY_MODES)
  anonymity?: (typeof ANONYMITY_MODES)[number];

  @IsOptional()
  @IsBoolean()
  collectDepartment?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => AudienceDto)
  audiences?: AudienceDto[];

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_QUESTIONS)
  @ValidateNested({ each: true })
  @Type(() => QuestionDto)
  questions?: QuestionDto[];
}

export class AnswerDto {
  @IsUUID()
  questionId!: string;

  /** A number for a scale, text for a choice or free text; checked against the question in the rules. */
  @Allow()
  value?: unknown;
}

export class RespondDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_QUESTIONS)
  @ValidateNested({ each: true })
  @Type(() => AnswerDto)
  answers!: AnswerDto[];
}

export class ListManageSurveysDto {
  @IsOptional()
  @IsIn(['DRAFT', 'OPEN', 'CLOSED'])
  status?: 'DRAFT' | 'OPEN' | 'CLOSED';
}

export class SettingsDto {
  @Type(() => Number)
  @IsInt()
  @Min(MIN_RESPONDENTS_FLOOR)
  @Max(MIN_RESPONDENTS_CEILING)
  minRespondents!: number;
}
