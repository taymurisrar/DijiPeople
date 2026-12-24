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

export const HANDLER_STATUSES = [
  'IN_PROGRESS',
  'PENDING_REQUESTER',
  'RESOLVED',
] as const;
export type HandlerStatus = (typeof HANDLER_STATUSES)[number];

export class CommentDto {
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  body!: string;
}

export class HandlerCommentDto extends CommentDto {
  /** An internal note is never shown to the person who asked. */
  @IsOptional()
  @IsBoolean()
  internal?: boolean;
}

export class ReopenDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(4000)
  body?: string;
}

export class SetStatusDto {
  @IsIn(HANDLER_STATUSES)
  status!: HandlerStatus;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(4000)
  resolution?: string;
}

export class AssignDto {
  @IsUUID()
  userId!: string;
}

export class AttachmentUploadDto {
  @IsOptional()
  @IsIn(['REQUESTER', 'INTERNAL'])
  visibility?: 'REQUESTER' | 'INTERNAL';
}

export class ListCasesDto {
  @IsOptional()
  @IsIn(['OPEN', 'IN_PROGRESS', 'PENDING_REQUESTER', 'RESOLVED', 'CLOSED'])
  status?: string;

  @IsOptional()
  @IsUUID()
  queueId?: string;
}

export class QueueDto {
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name!: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1439)
  startMinute?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1440)
  endMinute?: number;
}

export class UpdateQueueDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1439)
  startMinute?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1440)
  endMinute?: number;
}

export class MemberDto {
  @IsUUID()
  userId!: string;

  @IsIn(['HANDLER', 'LEAD'])
  role!: 'HANDLER' | 'LEAD';
}

export class SetMembersDto {
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => MemberDto)
  members!: MemberDto[];
}

export class SetRouteDto {
  /** Null clears the route, so the type falls to the default queue. */
  @IsOptional()
  @IsUUID()
  queueId?: string | null;
}

export class RequeueDto {
  @IsUUID()
  queueId!: string;
}
