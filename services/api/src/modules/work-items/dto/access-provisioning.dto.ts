import { Transform, Type } from 'class-transformer';
import {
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

/*
 * DP-MASTER WP-14.S6. Bodies for provisioning attempts, provider credentials and the signed
 * confirmation callback. Unknown fields are a 400, so a caller cannot name a status, a tenant
 * or an actor.
 */
const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export const OPERATIONS = ['PROVISION', 'REVOKE'] as const;

export class DispatchProvisioningDto {
  @IsUUID()
  requestId!: string;

  @IsIn(OPERATIONS)
  operation!: (typeof OPERATIONS)[number];
}

export class ListProvisioningAttemptsDto {
  @IsUUID()
  requestId!: string;
}

export class CreateProvisioningCredentialDto {
  @IsString()
  @Matches(/^[a-z][a-z0-9-]{0,31}$/)
  providerKey!: string;

  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(80)
  label!: string;
}

export class ProvisioningCallbackDto {
  @IsUUID()
  credentialId!: string;

  /** Seconds since the epoch, as the provider's clock reads it. */
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(9_999_999_999)
  timestamp!: number;

  @IsString()
  @Matches(/^[A-Za-z0-9_-]{16,64}$/)
  nonce!: string;

  @IsUUID()
  attemptId!: string;

  @IsIn(['CONFIRMED', 'FAILED'])
  outcome!: 'CONFIRMED' | 'FAILED';

  @IsOptional()
  @IsString()
  @MaxLength(200)
  reference?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;

  /** Hex HMAC-SHA256 over the canonical string (see AccessProvisioningService.canonical). */
  @IsString()
  @Matches(/^[0-9a-f]{64}$/)
  signature!: string;
}
