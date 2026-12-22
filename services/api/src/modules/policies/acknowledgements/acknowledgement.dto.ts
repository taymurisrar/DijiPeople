import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import {
  AUDIENCE_TYPES,
  type AudienceType,
} from '../../announcements/announcement-rules';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class CampaignAudienceDto {
  @IsIn(AUDIENCE_TYPES)
  type!: AudienceType;

  @IsOptional()
  @IsUUID()
  targetId?: string;
}

export class CreateCampaignDto {
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  title!: string;

  @IsUUID()
  policyId!: string;

  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(10000)
  summary!: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  dueOn?: string | null;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => CampaignAudienceDto)
  audiences!: CampaignAudienceDto[];
}

export class NewVersionDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(10000)
  summary?: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  dueOn?: string | null;
}

export class AcknowledgeDto {
  @IsIn(['TYPED', 'DRAWN'])
  method!: 'TYPED' | 'DRAWN';

  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  signerName!: string;

  @IsOptional()
  @IsString()
  signatureImage?: string;

  @IsBoolean()
  statementAccepted!: boolean;
}
