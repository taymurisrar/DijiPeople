import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
const upper = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toUpperCase() : value;
const bool = ({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class RequisitionFieldsDto {
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  positionTitle!: string;

  @IsInt()
  @Min(1)
  @Max(500)
  headcount!: number;

  @IsUUID()
  departmentId!: string;

  @IsOptional()
  @IsUUID()
  businessUnitId?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(160)
  site?: string;

  @Matches(DAY)
  neededBy!: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(1_000_000_000)
  budgetBandMin?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(1_000_000_000)
  budgetBandMax?: number;

  @IsOptional()
  @Transform(upper)
  @Matches(/^[A-Z]{3}$/)
  currencyCode?: string;

  @Transform(trim)
  @IsString()
  @MinLength(5)
  @MaxLength(4000)
  justification!: string;

  /** Defaults to the caller's own employee record. */
  @IsOptional()
  @IsUUID()
  hiringManagerEmployeeId?: string;
}

export class CreateRequisitionDto extends RequisitionFieldsDto {}
export class UpdateRequisitionDto extends RequisitionFieldsDto {}

export class SubmitRequisitionDto {
  /** The requester asks for the headcount to be approved past the budget. */
  @IsOptional()
  @Transform(bool)
  @IsBoolean()
  exceptionRequested?: boolean;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(2000)
  exceptionNote?: string;
}

export class DecideRequisitionDto {
  @IsIn(['APPROVE', 'REJECT'])
  decision!: 'APPROVE' | 'REJECT';

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(2000)
  note?: string;

  /** Approve past the budget. Needs requisitions:MANAGE and a note. */
  @IsOptional()
  @Transform(bool)
  @IsBoolean()
  approveException?: boolean;
}

export class ListRequisitionsDto {
  @IsOptional()
  @IsIn(['DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'CANCELLED'])
  status?: 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

  @IsOptional()
  @IsUUID()
  departmentId?: string;

  /** Only the ones waiting on you. */
  @IsOptional()
  @Transform(bool)
  @IsBoolean()
  awaitingMe?: boolean;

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

export class UpsertBudgetDto {
  @IsUUID()
  departmentId!: string;

  @Matches(DAY)
  periodStart!: string;

  @Matches(DAY)
  periodEnd!: string;

  @IsInt()
  @Min(0)
  @Max(100000)
  approvedHeadcount!: number;
}

export class ListBudgetsDto {
  @IsOptional()
  @IsUUID()
  departmentId?: string;
}
