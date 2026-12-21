import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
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
export const ASSET_KINDS = [
  'OPERATIONAL_EQUIPMENT',
  'LAPTOP',
  'MOBILE_DEVICE',
  'PERIPHERAL',
  'VEHICLE',
  'TOOL',
  'UNIFORM_PPE',
  'ACCESS_CARD',
  'OTHER',
] as const;
export const ASSET_CONDITIONS = [
  'NEW',
  'GOOD',
  'FAIR',
  'POOR',
  'DAMAGED',
] as const;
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

  @IsOptional()
  @IsIn(ASSET_KINDS as unknown as string[])
  kind?: (typeof ASSET_KINDS)[number];

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  serialNumber?: string;

  @IsOptional()
  @IsIn(ASSET_CONDITIONS as unknown as string[])
  condition?: (typeof ASSET_CONDITIONS)[number];

  @IsOptional()
  @IsDateString()
  purchaseDate?: string;

  @IsOptional()
  @IsDateString()
  warrantyExpiresOn?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(120)
  supplier?: string;

  /** Cost fields need the work-asset-costs.write privilege; the service enforces it. */
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(99999999999)
  purchaseCost?: number;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @Matches(/^[A-Z]{3}$/)
  currencyCode?: string;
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

  @IsOptional()
  @IsIn(ASSET_KINDS as unknown as string[])
  kind?: (typeof ASSET_KINDS)[number];

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  serialNumber?: string;

  @IsOptional()
  @IsIn(ASSET_CONDITIONS as unknown as string[])
  condition?: (typeof ASSET_CONDITIONS)[number];

  @IsOptional()
  @IsDateString()
  purchaseDate?: string;

  @IsOptional()
  @IsDateString()
  warrantyExpiresOn?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(120)
  supplier?: string;

  /** Cost fields need the work-asset-costs.write privilege; the service enforces it. */
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(99999999999)
  purchaseCost?: number;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @Matches(/^[A-Z]{3}$/)
  currencyCode?: string;

  /** Compare-and-set: when sent and stale the edit is refused with a reload message. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  expectedVersion?: number;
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

  @IsOptional()
  @IsIn(ASSET_KINDS as unknown as string[])
  kind?: (typeof ASSET_KINDS)[number];

  /** Only what the caller holds now, whatever their read level (the my-assets screen). */
  @IsOptional()
  @Transform(
    ({ value }: { value: unknown }) => value === 'true' || value === true,
  )
  @IsBoolean()
  mine?: boolean;

  /** Matches the key, the name or the serial number. */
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

  /** Condition handed over; defaults to the asset's recorded condition. */
  @IsOptional()
  @IsIn(ASSET_CONDITIONS as unknown as string[])
  condition?: (typeof ASSET_CONDITIONS)[number];
}

/** Return the asset: the open assignment ends and the condition is recorded. */
export class ReturnWorkAssetDto {
  @IsIn(ASSET_CONDITIONS as unknown as string[])
  condition!: (typeof ASSET_CONDITIONS)[number];

  /**
   * The assignment the caller was looking at. When it is no longer the open one (someone
   * else moved the asset first) the request is refused with 409 instead of acting on a
   * holder the caller never saw.
   */
  @IsOptional()
  @IsUUID()
  expectedAssignmentId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

/** Hand the asset straight to another person, team or site. */
export class TransferWorkAssetDto {
  @IsIn(ASSET_ASSIGNEE_KINDS as unknown as string[])
  assigneeKind!: (typeof ASSET_ASSIGNEE_KINDS)[number];

  @IsUUID()
  assigneeId!: string;

  /**
   * The assignment the caller was looking at. When it is no longer the open one (someone
   * else moved the asset first) the request is refused with 409 instead of acting on a
   * holder the caller never saw.
   */
  @IsOptional()
  @IsUUID()
  expectedAssignmentId?: string;

  /** Condition when it leaves the current holder. */
  @IsIn(ASSET_CONDITIONS as unknown as string[])
  condition!: (typeof ASSET_CONDITIONS)[number];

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
