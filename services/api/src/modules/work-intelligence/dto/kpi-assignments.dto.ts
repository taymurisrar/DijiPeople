import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsNumber,
  IsOptional,
  IsUUID,
  Matches,
  ValidateNested,
} from 'class-validator';
import {
  MAX_BULK_EMPLOYEES,
  MAX_SCORECARD_ITEMS,
} from '../kpi-assignment-rules';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const bool = ({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value;

export class ScorecardItemDto {
  @IsUUID()
  definitionId!: string;

  /** Percent of the scorecard, positive, at most two decimals; the items must total 100. */
  @IsNumber({ maxDecimalPlaces: 2 })
  weight!: number;

  @IsNumber({ maxDecimalPlaces: 4 })
  targetValue!: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 4 })
  thresholdValue?: number | null;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 4 })
  stretchValue?: number | null;
}

/** The scorecard fields shared by one employee and a bulk save. */
export class ScorecardFieldsDto {
  @Matches(DAY, { message: 'Use a date as YYYY-MM-DD.' })
  effectiveFrom!: string;

  @IsOptional()
  @Matches(DAY, { message: 'Use a date as YYYY-MM-DD.' })
  effectiveTo?: string;

  @IsArray()
  @ArrayMaxSize(MAX_SCORECARD_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => ScorecardItemDto)
  items!: ScorecardItemDto[];

  /** Explicit overlap resolution: end or cancel what the new window covers instead of refusing. */
  @IsOptional()
  @IsBoolean()
  replaceOverlapping?: boolean;
}

export class SaveScorecardDto extends ScorecardFieldsDto {
  @IsUUID()
  employeeId!: string;
}

export class BulkScorecardDto extends ScorecardFieldsDto {
  @IsArray()
  @ArrayMaxSize(MAX_BULK_EMPLOYEES)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  employeeIds!: string[];
}

export class EndScorecardDto {
  @IsUUID()
  employeeId!: string;

  @Matches(DAY, { message: 'Use a date as YYYY-MM-DD.' })
  effectiveTo!: string;
}

export class ListKpiAssignmentsDto {
  @IsOptional()
  @IsUUID()
  employeeId?: string;

  @IsOptional()
  @IsUUID()
  definitionId?: string;

  /** Show what was in force on this day; today (tenant zone) when omitted. */
  @IsOptional()
  @Matches(DAY, { message: 'Use a date as YYYY-MM-DD.' })
  asOf?: string;

  /** Also list windows that have ended or have not started. */
  @IsOptional()
  @Transform(bool)
  @IsBoolean()
  includeInactive?: boolean;
}

export class SetEligibilityDto {
  @IsArray()
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  levelIds!: string[];

  @IsArray()
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  teamIds!: string[];

  @IsArray()
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  workProfileIds!: string[];
}
