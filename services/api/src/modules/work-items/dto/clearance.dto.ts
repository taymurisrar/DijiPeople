import { Transform, Type } from 'class-transformer';
import {
  IsDateString,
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

/*
 * DP-MASTER WP-14.S4. Bodies for clearance. Unknown fields are a 400, so a caller cannot
 * name a status, an item list, a tenant or a waiver author.
 */
const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export const CLEARANCE_KINDS = ['TERMINATION', 'TRANSFER'] as const;

export class OpenClearanceDto {
  @IsUUID()
  employeeId!: string;

  @IsIn(CLEARANCE_KINDS)
  kind!: (typeof CLEARANCE_KINDS)[number];

  /** The day the separation takes effect (a date, not a time). */
  @IsDateString({ strict: true })
  effectiveOn!: string;
}

export class WaiveClearanceItemDto {
  @Transform(trim)
  @IsString()
  @MinLength(10)
  @MaxLength(500)
  reason!: string;
}

export class ListClearanceDto {
  @IsOptional()
  @IsIn(['OPEN', 'COMPLETE'])
  status?: 'OPEN' | 'COMPLETE';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  take?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  skip?: number;
}
