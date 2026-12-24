import {
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The binding fields; the registry rules (what a source supports) are checked in the service. */
export class SaveSourceBindingDto {
  @IsString()
  @MaxLength(80)
  sourceKey!: string;

  @IsIn(['VERIFIED_ONLY', 'RECORDED_OR_VERIFIED'])
  evidenceRequirement!: 'VERIFIED_ONLY' | 'RECORDED_OR_VERIFIED';

  @IsInt()
  minSampleSize!: number;

  @IsOptional()
  @IsIn(['NONE', 'WORK_TYPE_WEIGHTS'])
  complexityMode?: 'NONE' | 'WORK_TYPE_WEIGHTS';

  /** { workTypeKey: weight }; the service validates keys and ranges. */
  @IsOptional()
  @IsObject()
  complexityWeights?: Record<string, number> | null;

  @IsOptional()
  @IsIn(['NONE', 'PER_CAPACITY_HOUR'])
  contextNormalization?: 'NONE' | 'PER_CAPACITY_HOUR';
}

export class ListSourceBindingsDto {
  @IsUUID()
  definitionId!: string;
}

export class MeasureQueryDto {
  /** Defaults to the caller's own record. */
  @IsOptional()
  @IsUUID()
  employeeId?: string;

  @Matches(DAY, { message: 'Use a date as YYYY-MM-DD.' })
  from!: string;

  @Matches(DAY, { message: 'Use a date as YYYY-MM-DD.' })
  to!: string;
}
