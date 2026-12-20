import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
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

export const BLOCKER_CATEGORIES = [
  'WAITING_ON_PERSON',
  'WAITING_ON_APPROVAL',
  'EQUIPMENT_OR_SYSTEM_DOWNTIME',
  'EXTERNAL_PARTY',
  'MATERIAL_OR_STOCK',
  'DECISION_NEEDED',
  'ACCESS_OR_TOOLING',
  'OTHER',
] as const;
export const BLOCKER_CAUSES = [
  'UNDETERMINED',
  'WORKER_CONTROLLABLE',
  'TEAM_CONTROLLABLE',
  'MANAGEMENT',
  'EXTERNAL',
] as const;

const toBoolean = ({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value;
import { Transform } from 'class-transformer';

export class RaiseBlockerDto {
  @IsIn(BLOCKER_CATEGORIES as unknown as string[])
  category!: (typeof BLOCKER_CATEGORIES)[number];

  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  reason!: string;

  /** Who must act to clear it. */
  @IsOptional()
  @IsUUID()
  ownerEmployeeId?: string;

  @IsOptional()
  @IsDateString()
  dueAt?: string;

  /** The reporter's own view of the cause. Optional, and open to review. */
  @IsOptional()
  @IsIn(BLOCKER_CAUSES as unknown as string[])
  cause?: (typeof BLOCKER_CAUSES)[number];
}

export class UpdateBlockerDto {
  @IsOptional()
  @IsUUID()
  ownerEmployeeId?: string;

  @IsOptional()
  @IsDateString()
  dueAt?: string;

  @IsOptional()
  @IsIn(BLOCKER_CATEGORIES as unknown as string[])
  category?: (typeof BLOCKER_CATEGORIES)[number];

  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  reason?: string;
}

/**
 * WP-38.S3: hand a blocker to the team, queue or person who can clear it. A field left
 * out is unchanged; null clears it. Every route carries a reason and is kept as history.
 */
export class RouteBlockerDto {
  @IsOptional()
  @IsUUID()
  teamId?: string | null;

  @IsOptional()
  @IsUUID()
  queueId?: string | null;

  @IsOptional()
  @IsUUID()
  ownerEmployeeId?: string | null;

  @IsOptional()
  @IsDateString()
  dueAt?: string | null;

  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}

export class SetCauseDto {
  @IsIn(BLOCKER_CAUSES as unknown as string[])
  cause!: (typeof BLOCKER_CAUSES)[number];

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class EscalateDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class CloseBlockerDto {
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  resolution!: string;
}

/**
 * Resolving can name the decision that resolved the blocker (WP-38.S2). Without one
 * the call behaves exactly as it always has.
 */
export class ResolveBlockerDto {
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  resolution!: string;

  @IsOptional()
  @IsUUID()
  resolvedByDecisionId?: string;
}

export class ListBlockersDto {
  @IsOptional()
  @IsIn(['OPEN', 'RESOLVED', 'CANCELLED'])
  status?: 'OPEN' | 'RESOLVED' | 'CANCELLED';

  /** Raised inside [raisedFrom, raisedTo): the same cohort the trends count. */
  @IsOptional()
  @IsDateString()
  raisedFrom?: string;

  @IsOptional()
  @IsDateString()
  raisedTo?: string;

  /** Resolved inside [resolvedFrom, resolvedTo). */
  @IsOptional()
  @IsDateString()
  resolvedFrom?: string;

  @IsOptional()
  @IsDateString()
  resolvedTo?: string;

  /** Drill-through from the trends: exactly these blockers, still within the caller's reach. */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.split(',').filter(Boolean) : value,
  )
  @IsArray()
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  ids?: string[];

  /** Blockers that wait on me. */
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  mine?: boolean;

  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  overdue?: boolean;

  @IsOptional()
  @IsUUID()
  workItemId?: string;

  @IsOptional()
  @IsUUID()
  projectId?: string;

  /** WP-18.S2: blockers this person must act on (the operations center drills here). */
  @IsOptional()
  @IsUUID()
  ownerEmployeeId?: string;

  /** WP-18.S2: blockers on work this person owns, whoever must clear them. */
  @IsOptional()
  @IsUUID()
  workOwnerEmployeeId?: string;

  /** WP-18.S2: who or what the delay is judged to be down to. */
  @IsOptional()
  @IsIn(BLOCKER_CAUSES as unknown as string[])
  cause?: (typeof BLOCKER_CAUSES)[number];

  /** Routed to this team / queue (WP-38.S3). */
  @IsOptional()
  @IsUUID()
  routedTeamId?: string;

  @IsOptional()
  @IsUUID()
  routedQueueId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  take?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  skip?: number;
}

export class BlockerTrendsDto {
  @IsDateString()
  from!: string;

  @IsDateString()
  to!: string;

  @IsIn(['WEEK', 'MONTH'])
  bucket!: 'WEEK' | 'MONTH';

  /** Offset of the reporting calendar from UTC, in minutes. Defaults to UTC. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(-840)
  @Max(840)
  utcOffsetMinutes?: number;
}

export class BlockerSummaryDto {
  @IsDateString()
  from!: string;

  @IsDateString()
  to!: string;

  @IsOptional()
  @IsUUID()
  projectId?: string;
}

/** BUG-4786: which blocker the team picker is for, and an optional name search. */
export class RouteTeamsQueryDto {
  @IsUUID()
  blockerId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  q?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  take?: number;
}
