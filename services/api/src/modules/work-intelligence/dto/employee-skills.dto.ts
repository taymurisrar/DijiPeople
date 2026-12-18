import { Transform } from 'class-transformer';
import {
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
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

  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  skill!: string;

  @IsIn(SKILL_PROFICIENCIES as unknown as string[])
  proficiency!: (typeof SKILL_PROFICIENCIES)[number];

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
  @Matches(DATE_ONLY)
  effectiveTo?: string;
}
