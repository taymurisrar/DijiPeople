import { Transform, Type } from 'class-transformer';
import {
  IsDateString,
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

export const ASSET_STATUSES = ['ACTIVE', 'RETIRED'] as const;
export const ASSET_ASSIGNEE_KINDS = ['EMPLOYEE', 'TEAM', 'LOCATION'] as const;
export const ASSET_MAINTENANCE_TYPES = [
  'PREVENTIVE',
  'CORRECTIVE',
  'INSPECTION',
] as const;
export const ASSET_MAINTENANCE_STATUSES = [
  'PLANNED',
  'COMPLETED',
  'VOIDED',
] as const;

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class CreateWorkAssetDto {
  /** The stable per-tenant code; unique with the tenant and never reused. */
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(40)
  @Matches(/^[A-Za-z0-9][A-Za-z0-9._-]*$/)
  key!: string;

  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(60)
  category?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @IsOptional()
  @IsUUID()
  locationId?: string;

  @IsOptional()
  @IsUUID()
  ownerEmployeeId?: string;
}

/** The key is the identity other records quote, so it is not editable. */
export class UpdateWorkAssetDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(60)
  category?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @IsOptional()
  @IsUUID()
  locationId?: string | null;

  @IsOptional()
  @IsUUID()
  ownerEmployeeId?: string | null;
}

export class ReasonDto {
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  reason!: string;
}

export class ListWorkAssetsDto {
  @IsOptional()
  @IsIn(ASSET_STATUSES as unknown as string[])
  status?: (typeof ASSET_STATUSES)[number];

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(60)
  category?: string;

  @IsOptional()
  @IsUUID()
  locationId?: string;

  /** Matches the key or the name. */
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(120)
  q?: string;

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

export class AssignWorkAssetDto {
  @IsIn(ASSET_ASSIGNEE_KINDS as unknown as string[])
  assigneeKind!: (typeof ASSET_ASSIGNEE_KINDS)[number];

  @IsUUID()
  assigneeId!: string;

  /** Defaults to now. */
  @IsOptional()
  @IsDateString()
  startsAt?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class EndWorkAssetAssignmentDto {
  /** Defaults to now. */
  @IsOptional()
  @IsDateString()
  endsAt?: string;
}

export class CreateWorkAssetMaintenanceDto {
  @IsIn(ASSET_MAINTENANCE_TYPES as unknown as string[])
  type!: (typeof ASSET_MAINTENANCE_TYPES)[number];

  @IsOptional()
  @IsDateString()
  plannedFor?: string;

  /** Supplying it records work already done: the row is born COMPLETED. */
  @IsOptional()
  @IsDateString()
  performedAt?: string;

  @IsOptional()
  @IsUUID()
  performedByEmployeeId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @IsOptional()
  @IsUUID()
  downtimeEventId?: string;
}

/** Only a PLANNED row can be changed. */
export class UpdateWorkAssetMaintenanceDto {
  @IsOptional()
  @IsDateString()
  plannedFor?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}

export class CompleteWorkAssetMaintenanceDto {
  @IsDateString()
  performedAt!: string;

  @IsOptional()
  @IsUUID()
  performedByEmployeeId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}

export class ListWorkAssetMaintenanceDto {
  @IsOptional()
  @IsIn(ASSET_MAINTENANCE_STATUSES as unknown as string[])
  status?: (typeof ASSET_MAINTENANCE_STATUSES)[number];
}
