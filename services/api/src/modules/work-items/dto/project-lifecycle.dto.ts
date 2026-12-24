import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

const toBoolean = ({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value;

export class CreateProjectTemplateDto {
  @IsString()
  @Matches(/^[a-z0-9][a-z0-9._-]{1,63}$/)
  key!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(200)
  name!: string;

  /** Shape and bounds are checked by validateTemplateDefinition, not here. */
  @IsObject()
  definition!: Record<string, unknown>;
}

export class UpdateProjectTemplateDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  name?: string;

  @IsOptional()
  @IsObject()
  definition?: Record<string, unknown>;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class ListProjectTemplatesDto {
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  includeInactive?: boolean;
}

export class ApplyProjectTemplateDto {
  @IsUUID()
  templateId!: string;

  /** Makes a retry safe: the same key applies a template to a project once. */
  @IsString()
  @Matches(/^[A-Za-z0-9._-]{8,100}$/)
  runKey!: string;

  @IsOptional()
  @IsDateString()
  startDate?: string;

  /** Unassigned unless given. */
  @IsOptional()
  @IsUUID()
  ownerEmployeeId?: string;
}

export class StartProjectClosureDto {
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  reviewNote?: string;
}

export class CloseProjectDto {
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  reviewNote!: string;

  @IsOptional()
  @IsUUID()
  reassignOpenTo?: string;

  @IsOptional()
  @IsBoolean()
  cancelOpen?: boolean;
}

export class ReopenProjectDto {
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  reason?: string;
}
