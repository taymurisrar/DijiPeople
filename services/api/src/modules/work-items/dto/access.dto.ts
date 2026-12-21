import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  MinLength,
  Max,
  ValidateIf,
} from 'class-validator';

/*
 * DP-MASTER WP-14.S3. Request bodies for the access catalogue and access requests. The global
 * pipe forbids unknown fields, so nothing here can carry a tenant, a status, a decision stamp
 * or an actor: those are decided by the server.
 */
export const ACCESS_RESOURCE_KINDS = [
  'APPLICATION',
  'SYSTEM',
  'FOLDER',
  'VPN',
  'DEVICE_POLICY',
  'OTHER',
] as const;
export const ACCESS_REQUEST_STATUSES = [
  'REQUESTED',
  'APPROVED',
  'REJECTED',
  'PROVISION_PENDING',
  'PROVISIONED',
  'REVOKE_PENDING',
  'REVOKED',
  'CANCELLED',
] as const;

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
const toBool = ({ value }: { value: unknown }) =>
  value === true || value === 'true';

export class CreateAccessResourceDto {
  @Transform(trim)
  @IsString()
  @Matches(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/)
  key!: string;

  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @IsOptional()
  @IsIn(ACCESS_RESOURCE_KINDS)
  kind?: (typeof ACCESS_RESOURCE_KINDS)[number];

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  description?: string;

  @IsOptional()
  @IsUUID()
  ownerEmployeeId?: string;

  @IsOptional()
  @IsUUID()
  provisionerEmployeeId?: string;

  /** Which adapter carries the change out; checked against the available providers. */
  @IsOptional()
  @IsString()
  @Matches(/^[a-z][a-z0-9-]{0,31}$/)
  providerKey?: string;

  /** Adapter settings; only the mock provider reads any (a scripted list of outcomes). */
  @IsOptional()
  @IsObject()
  providerConfig?: Record<string, unknown>;
}

export class UpdateAccessResourceDto {
  @Type(() => Number)
  @IsInt()
  @Min(0)
  expectedVersion!: number;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsIn(ACCESS_RESOURCE_KINDS)
  kind?: (typeof ACCESS_RESOURCE_KINDS)[number];

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  description?: string;

  /** null clears the owner (HR then decides). */
  @ValidateIf((_, value) => value !== undefined)
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  ownerEmployeeId?: string | null;

  @ValidateIf((_, value) => value !== undefined)
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  provisionerEmployeeId?: string | null;

  @IsOptional()
  @IsString()
  @Matches(/^[a-z][a-z0-9-]{0,31}$/)
  providerKey?: string;

  /** null clears the settings. */
  @ValidateIf((_, value) => value !== undefined)
  @ValidateIf((_, value) => value !== null)
  @IsObject()
  providerConfig?: Record<string, unknown> | null;
}

export class ListAccessResourcesDto {
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  includeArchived?: boolean;

  @IsOptional()
  @IsEnum(ACCESS_RESOURCE_KINDS)
  kind?: (typeof ACCESS_RESOURCE_KINDS)[number];

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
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

export class CreateAccessRequestDto {
  @IsUUID()
  resourceId!: string;

  /** The person the access is for. Omitted: the caller. */
  @IsOptional()
  @IsUUID()
  employeeId?: string;

  /** Least privilege: say why the access is needed. */
  @Transform(trim)
  @IsString()
  @MinLength(10)
  @MaxLength(1000)
  justification!: string;
}

export class AccessNoteDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class AccessReasonDto {
  @Transform(trim)
  @IsString()
  @MinLength(5)
  @MaxLength(500)
  reason!: string;
}

export class ConfirmAccessDto {
  /** Ticket or change reference from the external system. */
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  reference?: string;
}

export class ListAccessRequestsDto {
  @IsOptional()
  @IsIn(ACCESS_REQUEST_STATUSES)
  status?: (typeof ACCESS_REQUEST_STATUSES)[number];

  /** mine: concerning me; approve: waiting for me to decide; provision: waiting for me to carry out. */
  @IsOptional()
  @IsIn(['mine', 'approve', 'provision'])
  scope?: 'mine' | 'approve' | 'provision';

  @IsOptional()
  @IsUUID()
  resourceId?: string;

  @IsOptional()
  @IsUUID()
  employeeId?: string;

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
