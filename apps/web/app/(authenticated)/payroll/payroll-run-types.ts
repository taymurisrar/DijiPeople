export type PayrollCalendarRecord = {
  id: string;
  tenantId: string;
  businessUnitId?: string | null;
  name: string;
  frequency: "MONTHLY" | "SEMI_MONTHLY" | "BIWEEKLY" | "WEEKLY";
  timezone: string;
  currencyCode: string;
  isDefault: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
};

export type PayrollPeriodRecord = {
  id: string;
  tenantId: string;
  payrollCalendarId: string;
  name: string;
  periodStart: string;
  periodEnd: string;
  cutoffDate?: string | null;
  paymentDate?: string | null;
  status:
    | "OPEN"
    | "INPUT_CLOSED"
    | "PROCESSING"
    | "APPROVED"
    | "PAID"
    | "LOCKED";
  payrollCalendar?: PayrollCalendarRecord;
};

export type PayrollRunRecord = {
  id: string;
  tenantId: string;
  payrollPeriodId: string;
  runNumber: number;
  status:
    | "DRAFT"
    | "CALCULATING"
    | "CALCULATED"
    | "REVIEWED"
    | "APPROVED"
    | "PAID"
    | "LOCKED"
    | "FAILED";
  calculatedAt?: string | null;
  lockedAt?: string | null;
  notes?: string | null;
  payrollPeriod?: PayrollPeriodRecord;
  employees?: PayrollRunEmployeeRecord[];
  exceptions?: PayrollExceptionRecord[];
};

export type PayrollJournalRecord = {
  id: string;
  payrollRunId: string;
  journalType: "ORIGINAL" | "REVERSAL" | "ADJUSTMENT";
  status: "DRAFT" | "GENERATED" | "EXPORTED" | "POSTED" | "REVERSED" | "VOIDED";
  journalNumber?: string | null;
  originalJournalId?: string | null;
  originalJournalNumber?: string | null;
  reversalJournalId?: string | null;
  generatedAt?: string | null;
  exportedAt?: string | null;
  postedAt?: string | null;
  reversedAt?: string | null;
  reversalReason?: string | null;
  debitTotal?: string;
  creditTotal?: string;
  balanced?: boolean;
  lines: PayrollJournalEntryLineRecord[];
};

export type PayrollJournalEntryLineRecord = {
  id: string;
  debitAmount: string;
  creditAmount: string;
  description?: string | null;
  account: { code: string; name: string; accountType: string };
  employee?: { employeeCode: string; firstName: string; lastName: string } | null;
  payComponent?: { code: string; name: string } | null;
  taxRule?: { code: string; name: string } | null;
};

export type TimePayrollInputRecord = {
  id: string;
  employeeId: string;
  sourceType: "ATTENDANCE" | "TIMESHEET" | "NO_SHOW" | "OVERTIME";
  sourceId?: string | null;
  workDate: string;
  regularHours: string;
  overtimeHours: string;
  absenceDays: string;
  status: "PREPARED" | "INCLUDED_IN_PAYROLL" | "EXCLUDED";
  employee?: {
    employeeCode: string;
    firstName: string;
    lastName: string;
  };
};

export type PayrollRunEmployeeRecord = {
  id: string;
  employeeId: string;
  status: string;
  currencyCode: string;
  grossEarnings: string;
  totalDeductions: string;
  totalTaxes: string;
  totalReimbursements: string;
  employerContributions: string;
  netPay: string;
  employee?: {
    id: string;
    employeeCode: string;
    firstName: string;
    lastName: string;
  };
  lineItems: PayrollRunLineItemRecord[];
};

export type PayrollRunLineItemRecord = {
  id: string;
  category: string;
  sourceType?: string | null;
  sourceId?: string | null;
  sourceLabel?: string | null;
  label: string;
  quantity?: string | null;
  rate?: string | null;
  amount: string;
  currencyCode: string;
  payComponent?: { code: string; name: string } | null;
};

export type PayrollExceptionRecord = {
  id: string;
  employeeId?: string | null;
  severity: "INFO" | "WARNING" | "ERROR" | "BLOCKER";
  errorType: string;
  message: string;
  isResolved: boolean;
  employee?: {
    employeeCode: string;
    firstName: string;
    lastName: string;
  } | null;
};

export type PayrollAdjustmentRecord = {
  id: string;
  employeeId: string;
  employeeName?: string;
  employeeCode?: string | null;
  label: string;
  amount: string;
  currencyCode: string;
  category: string;
  reason?: string | null;
  status: "DRAFT" | "SUBMITTED" | "APPROVED" | "REJECTED";
  approvedBy?: string | null;
  updatedAt?: string | null;
  payComponent?: { code: string; name: string } | null;
};

export type PayrollPaymentBatchRecord = {
  id: string;
  status: string;
  fileName: string;
  employerBankAccount?: string | null;
  currencyCode: string;
  totalAmount: string;
  generatedAt: string;
  submittedAt?: string | null;
  disbursedAt?: string | null;
  employees: number;
  completedEmployees: number;
  failedEmployees: number;
  documentId?: string | null;
  paymentLines: PayrollPaymentLineRecord[];
};

export type PayrollPaymentLineRecord = {
  id: string;
  employeeName: string;
  employeeCode: string;
  bankName?: string | null;
  maskedAccount: string;
  maskedAccountNumber?: string | null;
  maskedIban?: string | null;
  amount: string;
  currencyCode: string;
  status: string;
  transactionReference?: string | null;
  failureReason?: string | null;
  disbursedAt?: string | null;
  reconciledAt?: string | null;
  retryOfPaymentLineId?: string | null;
};

export type PayrollCostAllocationRecord = {
  id: string;
  employeeId: string;
  employeeName: string;
  employeeCode: string;
  projectId?: string | null;
  projectName?: string | null;
  customerId?: string | null;
  customerName?: string | null;
  allocationPercentage: string;
  originalAmount: string;
  currencyCode: string;
  reportingAmount?: string | null;
  reportingCurrency?: string | null;
  isBench: boolean;
};

export type PayrollCostAllocationListResponse = {
  items: PayrollCostAllocationRecord[];
  meta: {
    page: number;
    pageSize: number;
    total: number;
    pageCount: number;
  };
};

export type PayslipRecord = {
  id: string;
  tenantId: string;
  payrollRunId: string;
  payrollRunEmployeeId: string;
  employeeId: string;
  payslipNumber: string;
  status: "DRAFT" | "GENERATED" | "PUBLISHED" | "VOID";
  currencyCode: string;
  grossEarnings: string;
  totalDeductions: string;
  totalTaxes: string;
  totalReimbursements: string;
  employerContributions: string;
  netPay: string;
  generatedAt?: string | null;
  publishedAt?: string | null;
  voidedAt?: string | null;
  voidReason?: string | null;
  documentId?: string | null;
  employee?: {
    id: string;
    employeeCode: string;
    firstName: string;
    lastName: string;
    email?: string | null;
  };
  payrollRun?: PayrollRunRecord;
  lineItems: PayslipLineItemRecord[];
  eventLogs?: PayslipEventLogRecord[];
};

export type PayslipLineItemRecord = {
  id: string;
  category: string;
  label: string;
  quantity?: string | null;
  rate?: string | null;
  amount: string;
  currencyCode: string;
  displayOrder: number;
  displayOnPayslip: boolean;
  payComponent?: {
    id: string;
    code: string;
    name: string;
    componentType: string;
  } | null;
};

export type PayslipEventLogRecord = {
  id: string;
  eventType:
    | "GENERATED"
    | "REGENERATED"
    | "PUBLISHED"
    | "VOIDED"
    | "VIEWED"
    | "DOWNLOADED";
  actorUserId?: string | null;
  message?: string | null;
  createdAt: string;
};
