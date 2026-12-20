import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';

export const INBOX_WORK_KINDS = ['approval', 'task', 'work-item'] as const;
export type InboxWorkKind = (typeof INBOX_WORK_KINDS)[number];

export const INBOX_BULK_STATUSES = ['READ', 'DISMISSED', 'ARCHIVED'] as const;
export type InboxBulkStatus = (typeof INBOX_BULK_STATUSES)[number];

const toNumber = ({ value }: { value: unknown }) =>
  typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
const toBoolean = ({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value;

/** `GET /inbox/work` — the unified work queue (approvals and assigned work). */
export class ListInboxWorkQueryDto {
  @IsOptional()
  @Transform(toNumber)
  @IsInt()
  @Min(1)
  @Max(1000)
  page?: number;

  @IsOptional()
  @Transform(toNumber)
  @IsInt()
  @Min(1)
  @Max(50)
  pageSize?: number;

  @IsOptional()
  @IsIn(INBOX_WORK_KINDS)
  kind?: InboxWorkKind;

  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  unread?: boolean;
}

/** `POST /inbox/bulk` — one status for many of the caller's own notifications. */
export class BulkInboxStatusDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @IsString({ each: true })
  ids!: string[];

  @IsIn(INBOX_BULK_STATUSES)
  status!: InboxBulkStatus;
}
