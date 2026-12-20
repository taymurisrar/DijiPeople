import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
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
import { LEGACY_PROFICIENCIES } from '../skill-scale';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
const bool = ({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value;

export class ListSkillDefinitionsDto {
  @IsOptional()
  @Transform(bool)
  @IsBoolean()
  includeArchived?: boolean;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(60)
  category?: string;
}

export class CreateSkillDefinitionDto {
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name!: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(60)
  category?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  description?: string;
}

export class UpdateSkillDefinitionDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name?: string;

  /** An empty string clears the category. */
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(60)
  category?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  description?: string;
}

export class ScaleLevelDto {
  @IsInt()
  @Min(1)
  @Max(10)
  rank!: number;

  @Transform(trim)
  @IsString()
  @MaxLength(40)
  label!: string;

  @IsIn(LEGACY_PROFICIENCIES as unknown as string[])
  mapsTo!: (typeof LEGACY_PROFICIENCIES)[number];
}

export class SetProficiencyScaleDto {
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => ScaleLevelDto)
  levels!: ScaleLevelDto[];
}

export class MapLegacySkillDto {
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  legacyKey!: string;

  @IsUUID()
  skillId!: string;
}
