import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

const KEY = /^[a-z0-9][a-z0-9._-]{1,63}$/;
const LIST_MAX = 50;

/** What the user picked. Nothing here names a tenant, a plan or a price. */
export class IndustrySelectionDto {
  @IsString()
  @Matches(KEY, { message: 'industry must be an industry key.' })
  industry!: string;

  @IsArray()
  @ArrayMaxSize(LIST_MAX)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  profileKeys!: string[];

  @IsArray()
  @ArrayMaxSize(LIST_MAX)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  enableFeatureKeys!: string[];

  @IsArray()
  @ArrayMaxSize(LIST_MAX)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  disableFeatureKeys!: string[];

  @IsOptional()
  @IsBoolean()
  overwriteIndustry?: boolean;
}

/** An apply names the diff it was shown; a changed workspace refuses it. */
export class ApplyIndustrySetupDto extends IndustrySelectionDto {
  @IsString()
  @Matches(/^[a-f0-9]{64}$/, {
    message: 'fingerprint must come from a preview.',
  })
  fingerprint!: string;
}
