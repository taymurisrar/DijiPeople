import { Transform, Type } from 'class-transformer';
import {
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

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export const DISCUSSION_KINDS = ['COMMENT', 'QUESTION', 'ANSWER'] as const;

/** Exactly one of decisionId and meetingId is required; the service enforces it. */
export class CreateDiscussionMessageDto {
  @IsOptional()
  @IsUUID()
  decisionId?: string;

  @IsOptional()
  @IsUUID()
  meetingId?: string;

  @IsOptional()
  @IsUUID()
  parentId?: string;

  @IsIn(DISCUSSION_KINDS)
  kind!: (typeof DISCUSSION_KINDS)[number];

  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  body!: string;
}

export class UpdateDiscussionMessageDto {
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  body!: string;
}

export class ListDiscussionMessagesDto {
  @IsOptional()
  @IsUUID()
  decisionId?: string;

  @IsOptional()
  @IsUUID()
  meetingId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  take?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  skip?: number;
}
