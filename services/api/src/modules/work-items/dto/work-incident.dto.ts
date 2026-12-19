import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export const INCIDENT_KINDS = ['INCIDENT', 'HAZARD', 'NEAR_MISS'] as const;
export const INCIDENT_SEVERITIES = [
  'LOW',
  'MEDIUM',
  'HIGH',
  'CRITICAL',
] as const;
export const INCIDENT_STATUSES = [
  'REPORTED',
  'INVESTIGATING',
  'CLOSED',
  'VOIDED',
] as const;
export const INCIDENT_ACTION_KINDS = ['CORRECTIVE', 'PREVENTIVE'] as const;
export const INCIDENT_ACTION_STATUSES = [
  'OPEN',
  'COMPLETED',
  'VERIFIED',
  'CLOSED',
  'CANCELLED',
] as const;
export const ROOT_CAUSE_CLASSES = [
  'WORKER_CONTROLLABLE',
  'TEAM_CONTROLLABLE',
  'MANAGEMENT',
  'EXTERNAL',
] as const;
export const FEEDBACK_STATUSES = ['NEW', 'ACKNOWLEDGED'] as const;

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** A reason or evidence note: required, bounded, and long enough to mean something. */
function note(min = 5, max = 2000) {
  return [Transform(trim), IsString(), MinLength(min), MaxLength(max)];
}
const required =
  (min = 5, max = 2000) =>
  (target: object, key: string) => {
    for (const d of note(min, max)) d(target, key);
  };

export class ReportIncidentDto {
  @IsIn(INCIDENT_KINDS)
  kind!: (typeof INCIDENT_KINDS)[number];

  @IsIn(INCIDENT_SEVERITIES)
  severity!: (typeof INCIDENT_SEVERITIES)[number];

  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(160)
  title!: string;

  @Transform(trim)
  @IsString()
  @MinLength(5)
  @MaxLength(4000)
  description!: string;

  @IsDateString()
  occurredAt!: string;

  @IsOptional()
  @IsUUID()
  locationId?: string;

  @IsOptional()
  @IsUUID()
  workItemId?: string;

  @IsOptional()
  @IsUUID()
  assetId?: string;

  @IsOptional()
  @IsUUID()
  downtimeEventId?: string;

  /** Hides the reporter from everyone but themselves. */
  @IsOptional()
  @IsBoolean()
  anonymous?: boolean;
}

export class ListIncidentsDto {
  @IsOptional()
  @IsIn(INCIDENT_STATUSES)
  status?: (typeof INCIDENT_STATUSES)[number];

  @IsOptional()
  @IsIn(INCIDENT_SEVERITIES)
  severity?: (typeof INCIDENT_SEVERITIES)[number];

  @IsOptional()
  @IsIn(INCIDENT_KINDS)
  kind?: (typeof INCIDENT_KINDS)[number];

  @IsOptional()
  @IsUUID()
  assetId?: string;

  @IsOptional()
  @IsUUID()
  workItemId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class ListIncidentActionsDto {
  @IsOptional()
  @IsIn(INCIDENT_ACTION_STATUSES)
  status?: (typeof INCIDENT_ACTION_STATUSES)[number];

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  overdue?: boolean;

  @IsOptional()
  @IsUUID()
  incidentId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

/** Every transition carries the version the caller saw, so two people cannot both win. */
export class VersionedReasonDto {
  @required(5, 1000)
  reason!: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  version?: number;
}

export class AssignInvestigatorDto {
  @IsUUID()
  employeeId!: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  version?: number;
}

export class RecordInvestigationDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(4000)
  findings?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(2000)
  rootCause?: string;

  @IsOptional()
  @IsIn(ROOT_CAUSE_CLASSES)
  rootCauseClass?: (typeof ROOT_CAUSE_CLASSES)[number];

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  version?: number;
}

export class CloseIncidentDto {
  @required(5, 2000)
  closureNote!: string;

  /** Required when no action was raised: why none was needed. */
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(5)
  @MaxLength(1000)
  noActionJustification?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  version?: number;
}

export class CreateIncidentActionDto {
  @IsIn(INCIDENT_ACTION_KINDS)
  kind!: (typeof INCIDENT_ACTION_KINDS)[number];

  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  title!: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(2000)
  description?: string;

  @IsUUID()
  ownerEmployeeId!: string;

  @IsDateString()
  dueDate!: string;
}

export class UpdateIncidentActionDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  title?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(2000)
  description?: string;

  @IsOptional()
  @IsUUID()
  ownerEmployeeId?: string;

  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  version?: number;
}

export class ActionNoteDto {
  @required(5, 2000)
  note!: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  version?: number;
}

export class RecordServiceFeedbackDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  rating!: number;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(60)
  category?: string;

  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(2000)
  comment!: string;

  @IsOptional()
  @IsUUID()
  workItemId?: string;

  @IsOptional()
  @IsUUID()
  incidentId?: string;

  @IsOptional()
  @IsBoolean()
  anonymous?: boolean;
}

export class ListServiceFeedbackDto {
  @IsOptional()
  @IsIn(FEEDBACK_STATUSES)
  status?: (typeof FEEDBACK_STATUSES)[number];

  @IsOptional()
  @IsUUID()
  workItemId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}
