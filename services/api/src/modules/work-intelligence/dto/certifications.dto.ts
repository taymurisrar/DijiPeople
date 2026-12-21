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

export const CERTIFICATE_STATES = [
  'PENDING',
  'VALID',
  'EXPIRING',
  'EXPIRED',
  'REVOKED',
  'SUPERSEDED',
] as const;

export class CreateCertificationTypeDto {
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(600)
  validityMonths?: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(6)
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(730, { each: true })
  reminderOffsetsDays?: number[];

  @IsOptional()
  @IsBoolean()
  requiresEvidence?: boolean;
}

export class UpdateCertificationTypeDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(600)
  validityMonths?: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(6)
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(730, { each: true })
  reminderOffsetsDays?: number[];

  @IsOptional()
  @IsBoolean()
  requiresEvidence?: boolean;
}

export class ListCertificationTypesDto {
  @IsOptional()
  @Transform(bool)
  @IsBoolean()
  includeArchived?: boolean;
}

export class ListCertificationsDto {
  @IsOptional()
  @IsUUID()
  employeeId?: string;

  @IsOptional()
  @IsUUID()
  typeId?: string;

  @IsOptional()
  @IsIn(CERTIFICATE_STATES)
  state?: (typeof CERTIFICATE_STATES)[number];

  @IsOptional()
  @Transform(bool)
  @IsBoolean()
  mine?: boolean;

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

class CertificateFields {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  issuer?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  number?: string;

  @Matches(DAY)
  issuedOn!: string;

  @IsOptional()
  @Matches(DAY)
  expiresOn?: string;

  @IsOptional()
  @IsUUID()
  evidenceDocumentId?: string;
}

export class CreateCertificationDto extends CertificateFields {
  @IsUUID()
  typeId!: string;

  @IsOptional()
  @IsUUID()
  employeeId?: string;
}

export class RenewCertificationDto extends CertificateFields {}

export class RevokeCertificationDto {
  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  reason!: string;
}
