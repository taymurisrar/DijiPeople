import { Transform } from 'class-transformer';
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

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
export const SKILL_PROFICIENCIES = [
  'BEGINNER',
  'INTERMEDIATE',
  'ADVANCED',
  'EXPERT',
] as const;

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class ListEmployeeSkillsDto {
  @IsOptional()
  @IsUUID()
  employeeId?: string;

  /** Only skills in force on this date (YYYY-MM-DD); all windows when absent. */
  @IsOptional()
  @Matches(DATE_ONLY)
  asOf?: string;
}

export class CreateEmployeeSkillDto {
  @IsUUID()
  employeeId!: string;

  /** Free text, only for a skill that is not in the catalogue yet (legacy path). */
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  skill?: string;

  /** WP-12.S1: a catalogue definition; takes the place of `skill`. */
  @IsOptional()
  @IsUUID()
  skillId?: string;

  /** The legacy four-value level; optional when `proficiencyRank` is given. */
  @IsOptional()
  @IsIn(SKILL_PROFICIENCIES as unknown as string[])
  proficiency?: (typeof SKILL_PROFICIENCIES)[number];

  /** WP-12.S1: the level on the tenant's proficiency scale (1 = lowest). */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10)
  proficiencyRank?: number;

  @Matches(DATE_ONLY)
  effectiveFrom!: string;

  @IsOptional()
  @Matches(DATE_ONLY)
  effectiveTo?: string;
}

export class UpdateEmployeeSkillDto {
  @IsOptional()
  @IsIn(SKILL_PROFICIENCIES as unknown as string[])
  proficiency?: (typeof SKILL_PROFICIENCIES)[number];

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10)
  proficiencyRank?: number;

  @IsOptional()
  @Matches(DATE_ONLY)
  effectiveTo?: string;
}

export class ExpireEmployeeSkillDto {
  /** The last day the skill counts; defaults to today when absent. */
  @IsOptional()
  @Matches(DATE_ONLY)
  effectiveTo?: string;
}
