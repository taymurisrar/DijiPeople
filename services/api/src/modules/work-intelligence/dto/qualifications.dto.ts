import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional, IsUUID } from 'class-validator';

const bool = ({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value;

export const SUBJECT_KINDS = ['CERTIFICATION_TYPE', 'TRAINING_COURSE'] as const;

export class CreateQualificationRequirementDto {
  @IsUUID()
  queueId!: string;

  @IsIn(SUBJECT_KINDS)
  subjectKind!: (typeof SUBJECT_KINDS)[number];

  @IsUUID()
  subjectId!: string;
}

export class ListQualificationRequirementsDto {
  @IsOptional()
  @IsUUID()
  queueId?: string;

  @IsOptional()
  @Transform(bool)
  @IsBoolean()
  includeArchived?: boolean;
}

export class EligibilityQueryDto {
  @IsOptional()
  @IsUUID()
  employeeId?: string;

  @IsOptional()
  @IsUUID()
  queueId?: string;
}
