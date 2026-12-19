import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_MESSAGE = 'must be a date as YYYY-MM-DD';

const toBoolean = ({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value;

export class ListRosterDto {
  @Matches(DATE_ONLY, { message: DATE_MESSAGE })
  from!: string;

  @Matches(DATE_ONLY, { message: DATE_MESSAGE })
  to!: string;

  @IsOptional()
  @IsUUID()
  teamId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  /** How many people the grid carries; the period is bounded separately. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  take?: number;
}

export class RosterPeriodDto {
  @Matches(DATE_ONLY, { message: DATE_MESSAGE })
  from!: string;

  @Matches(DATE_ONLY, { message: DATE_MESSAGE })
  to!: string;
}

export class CoverageDto extends RosterPeriodDto {
  @IsOptional()
  @IsUUID()
  teamId?: string;

  @IsOptional()
  @IsUUID()
  shiftTemplateId?: string;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1000)
  minimum!: number;
}

export class UpsertRosterEntryDto {
  @IsUUID()
  employeeId!: string;

  @Matches(DATE_ONLY, { message: DATE_MESSAGE })
  forDate!: string;

  /** Exactly one of shiftTemplateId and isOff. */
  @IsOptional()
  @IsUUID()
  shiftTemplateId?: string;

  @IsOptional()
  @IsBoolean()
  isOff?: boolean;

  /** Knowingly rostering over approved leave; needs a reason and roster.exception. */
  @IsOptional()
  @IsBoolean()
  governedException?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class DeleteRosterEntryDto {
  @IsUUID()
  employeeId!: string;

  @Matches(DATE_ONLY, { message: DATE_MESSAGE })
  forDate!: string;
}

export class CreateOpenShiftDto {
  @Matches(DATE_ONLY, { message: DATE_MESSAGE })
  forDate!: string;

  @IsUUID()
  shiftTemplateId!: string;

  @IsOptional()
  @IsUUID()
  teamId?: string;
}

export class ListOpenShiftsDto {
  @IsOptional()
  @Matches(DATE_ONLY, { message: DATE_MESSAGE })
  from?: string;

  @IsOptional()
  @Matches(DATE_ONLY, { message: DATE_MESSAGE })
  to?: string;

  @IsOptional()
  @IsIn(['OPEN', 'CLAIMED', 'CANCELLED'])
  status?: 'OPEN' | 'CLAIMED' | 'CANCELLED';

  @IsOptional()
  @IsUUID()
  teamId?: string;
}

export class CreateShiftSwapDto {
  @IsUUID()
  counterpartEmployeeId!: string;

  @Matches(DATE_ONLY, { message: DATE_MESSAGE })
  requesterDate!: string;

  @Matches(DATE_ONLY, { message: DATE_MESSAGE })
  counterpartDate!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class RespondShiftSwapDto {
  @IsIn(['accept', 'decline'])
  response!: 'accept' | 'decline';
}

export class DecideShiftSwapDto {
  @IsIn(['approve', 'reject'])
  decision!: 'approve' | 'reject';

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class ListShiftSwapsDto {
  /** mine = I asked; incoming = asked of me; approvals = awaiting a decision I may make. */
  @IsOptional()
  @IsIn(['mine', 'incoming', 'approvals'])
  view?: 'mine' | 'incoming' | 'approvals';

  @IsOptional()
  @IsIn([
    'PENDING_COUNTERPART',
    'PENDING_APPROVAL',
    'APPROVED',
    'REJECTED',
    'CANCELLED',
  ])
  status?:
    | 'PENDING_COUNTERPART'
    | 'PENDING_APPROVAL'
    | 'APPROVED'
    | 'REJECTED'
    | 'CANCELLED';

  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  openOnly?: boolean;
}

export class SwapCandidatesDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}
