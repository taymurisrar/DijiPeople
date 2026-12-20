import { Injectable } from '@nestjs/common';
import {
  ApprovalRequestStatus,
  ApprovalActorType,
  AttendanceEntryStatus,
  ClaimRequestStatus,
  EmployeeBenefitStatus,
  EmployeeEmploymentStatus,
  LeaveApprovalStepStatus,
  LeaveRequestStatus,
  LoanRequestStatus,
  NotificationEventCategory,
  NotificationStatus,
  OnboardingTaskStatus,
  PayrollExceptionSeverity,
  PayrollRunStatus,
  PayrollStatus,
  PayslipStatus,
  Prisma,
  TimesheetStatus,
  UserInvitationStatus,
  UserStatus,
} from '@prisma/client';
import { ROLE_KEYS } from '../../common/constants/rbac-matrix';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  ENTITLEMENT_GATED_MODULES,
  type TenantFeatureKey,
} from '../../common/constants/tenant-features';
import { TenantEntitlementService } from '../../common/security/tenant-entitlement.service';
import { ApprovalsService } from '../approvals/approvals.service';
import { AttendanceService } from '../attendance/attendance.service';
import {
  approvalModulesNotOffered,
  resolveEmployeeWorkspaceScope,
} from './employee-workspace-scope';

type DashboardWidgetType =
  | 'metric-card'
  | 'kpi-card'
  | 'chart'
  | 'table'
  | 'work-queue'
  | 'insight-list'
  | 'quick-actions'
  | 'profile-summary'
  | 'attendance-summary'
  | 'leave-summary'
  | 'payroll-summary'
  | 'timesheet-summary'
  | 'approval-aging'
  | 'compliance-status'
  | 'exception-list';

type DashboardSeverity = 'neutral' | 'good' | 'warning' | 'critical';

type DashboardAction = {
  key: string;
  label: string;
  href: string;
  description?: string;
  icon?: string;
  variant?: 'primary' | 'secondary' | 'danger';
  badgeCount?: number;
};

type DashboardWidget = {
  key: string;
  title: string;
  description?: string;
  type: DashboardWidgetType;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  order: number;
  value?: number | string;
  subtitle?: string;
  severity?: DashboardSeverity;
  trend?: {
    direction: 'up' | 'down' | 'flat';
    value: number | string;
    label: string;
  };
  data?: unknown;
  emptyState?: string;
  action?: DashboardAction;
  actions?: DashboardAction[];
};

type DashboardSection = {
  key: string;
  title: string;
  description?: string;
  layout: 'grid' | 'list' | 'table' | 'split';
  order: number;
  widgets: DashboardWidget[];
};

type DashboardView = {
  key: 'admin' | 'hr' | 'manager' | 'employee' | 'executive';
  label: string;
  description: string;
  icon: string;
  visible: true;
  order: number;
  badgeCount?: number;
  sections: DashboardSection[];
};

const currentEmployeeSelect = {
  id: true,
  firstName: true,
  lastName: true,
  employeeCode: true,
  managerEmployeeId: true,
  departmentId: true,
  designationId: true,
  employeeLevelId: true,
  businessUnitId: true,
  email: true,
  employmentStatus: true,
  hireDate: true,
  ownerUserId: true,
  manager: {
    select: {
      id: true,
      firstName: true,
      lastName: true,
      email: true,
    },
  },
  department: { select: { name: true } },
  designation: { select: { name: true } },
} satisfies Prisma.EmployeeSelect;

type CurrentEmployee = Prisma.EmployeeGetPayload<{
  select: typeof currentEmployeeSelect;
}>;

const PRIVILEGED_ROLES = new Set<string>([
  ROLE_KEYS.GLOBAL_ADMIN,
  ROLE_KEYS.SYSTEM_ADMIN,
  ROLE_KEYS.SYSTEM_CUSTOMIZER,
]);

export const DASHBOARD_ROUTES = new Set<string>([
  '/attendance',
  '/attendance/team',
  '/employees',
  '/employees/import',
  '/employees/new',
  '/leaves',
  '/leaves/approvals',
  '/leaves/new',
  '/me/payslips',
  '/onboarding',
  '/payroll',
  '/payroll/compensation',
  '/payroll/runs',
  '/my-profile',
  '/settings',
  '/settings/access',
  '/settings/approval-matrices',
  '/settings/attendance',
  '/settings/branding',
  '/settings/customization',
  '/settings/documents',
  '/settings/employees',
  '/settings/leave-policies',
  '/settings/payroll',
  '/settings/tenant',
  '/timesheets',
  '/timesheets/approvals',
  '/users',
  '/claims',
]);

@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    /*
     * The attendance module owns the work calendar, so the dashboard asks it
     * who was expected to attend rather than re-deriving schedules and holidays
     * from its own queries.
     */
    private readonly attendanceService: AttendanceService,
    /*
     * WP-13.S1: the employee workspace shows a section only when the tenant's
     * plan offers its module as well as the caller holding the privilege.
     */
    private readonly entitlements: TenantEntitlementService,
    private readonly approvals: ApprovalsService,
  ) {}

  async getSummary(currentUser: AuthenticatedUser) {
    const currentEmployee = await this.prisma.employee.findFirst({
      where: this.employeeBaseWhere(currentUser, {
        userId: currentUser.userId,
      }),
      select: currentEmployeeSelect,
    });

    const directReportsCount = currentEmployee
      ? await this.prisma.employee.count({
          where: this.employeeBaseWhere(currentUser, {
            managerEmployeeId: currentEmployee.id,
          }),
        })
      : 0;

    const canSeeAllViews = this.hasPrivilegedRole(currentUser);
    const canSeeAdmin = this.canAccessDashboardView(currentUser, 'admin');
    const canSeeHr = this.canAccessDashboardView(currentUser, 'hr');
    const canSeeManager = this.canAccessDashboardView(
      currentUser,
      'manager',
      directReportsCount,
    );
    const canSeeEmployee =
      canSeeAllViews ||
      Boolean(currentEmployee) ||
      this.canAccessDashboardView(currentUser, 'employee');
    const canSeeExecutive = this.canAccessDashboardView(
      currentUser,
      'executive',
    );

    const views = (
      await Promise.all([
        canSeeAdmin ? this.buildAdminView(currentUser) : null,
        canSeeHr ? this.buildHrView(currentUser) : null,
        canSeeManager
          ? this.buildManagerView(currentUser, currentEmployee?.id ?? null)
          : null,
        canSeeEmployee
          ? this.buildEmployeeView(currentUser, currentEmployee)
          : null,
        canSeeExecutive ? this.buildExecutiveView(currentUser) : null,
      ])
    ).filter((view): view is DashboardView => Boolean(view));

    return {
      defaultView: this.resolveDefaultView(currentUser, views),
      views: views.sort((a, b) => a.order - b.order),
    };
  }

  async getView(currentUser: AuthenticatedUser, viewKey: DashboardView['key']) {
    const summary = await this.getSummary(currentUser);
    const view = summary.views.find((candidate) => candidate.key === viewKey);
    if (!view) return { defaultView: viewKey, views: [] };
    return { defaultView: viewKey, views: [view] };
  }

  private async buildExecutiveView(
    currentUser: AuthenticatedUser,
  ): Promise<DashboardView> {
    const employeeWhere = this.employeeScopedWhere(currentUser);
    const today = this.getTodayRange();
    const canViewPayrollCost =
      this.hasPrivilegedRole(currentUser) ||
      this.hasAnyPermission(currentUser, [
        'payroll.read',
        'payroll-runs.read',
        'payroll-operations.read',
      ]);
    const [
      totalEmployees,
      activeEmployees,
      statusGroups,
      departmentGroups,
      businessUnitGroups,
      attendance,
      leave,
      pendingApprovals,
      payrollCost,
    ] = await Promise.all([
      this.prisma.employee.count({ where: employeeWhere }),
      this.prisma.employee.count({
        where: {
          ...employeeWhere,
          employmentStatus: EmployeeEmploymentStatus.ACTIVE,
        },
      }),
      this.prisma.employee.groupBy({
        by: ['employmentStatus'],
        where: employeeWhere,
        _count: { _all: true },
      }),
      this.prisma.employee.groupBy({
        by: ['departmentId'],
        where: employeeWhere,
        _count: { _all: true },
      }),
      this.prisma.employee.groupBy({
        by: ['businessUnitId'],
        where: employeeWhere,
        _count: { _all: true },
      }),
      this.getAttendanceOperations(currentUser, today, employeeWhere),
      this.getLeaveOperations(currentUser, true, employeeWhere),
      this.prisma.approvalRequest.count({
        where: {
          tenantId: currentUser.tenantId,
          status: ApprovalRequestStatus.PENDING,
        },
      }),
      canViewPayrollCost
        ? this.prisma.payrollRunEmployee.aggregate({
            where: {
              tenantId: currentUser.tenantId,
              employee: employeeWhere,
              payrollRun: { finalizedAt: { not: null } },
            },
            _sum: { grossEarnings: true, netPay: true },
          })
        : null,
    ]);
    const [departments, businessUnits] = await Promise.all([
      this.prisma.department.findMany({
        where: {
          tenantId: currentUser.tenantId,
          id: {
            in: departmentGroups.flatMap((group) =>
              group.departmentId ? [group.departmentId] : [],
            ),
          },
        },
        select: { id: true, name: true },
      }),
      this.prisma.businessUnit.findMany({
        where: {
          tenantId: currentUser.tenantId,
          id: {
            in: businessUnitGroups.flatMap((group) =>
              group.businessUnitId ? [group.businessUnitId] : [],
            ),
          },
        },
        select: { id: true, name: true },
      }),
    ]);
    const departmentNames = new Map(
      departments.map((item) => [item.id, item.name]),
    );
    const businessUnitNames = new Map(
      businessUnits.map((item) => [item.id, item.name]),
    );

    return {
      key: 'executive',
      label: 'Executive',
      description:
        'Read-only workforce and operating indicators within your organization scope.',
      icon: 'chart',
      visible: true,
      order: 25,
      badgeCount: pendingApprovals,
      sections: [
        this.section('overview', 'Workforce overview', 'grid', 10, [
          this.metric(
            'totalEmployees',
            'Total employees',
            totalEmployees,
            'Employees in your accessible organization scope.',
            '/employees',
          ),
          this.metric(
            'activeEmployees',
            'Active employees',
            activeEmployees,
            'Currently active employees.',
            '/employees',
          ),
          this.metric(
            'presentToday',
            'Present today',
            attendance.checkedIn,
            'Employees with attendance today.',
            '/attendance',
          ),
          this.metric(
            'onLeaveToday',
            'On leave today',
            leave.currentlyOnLeave,
            'Employees on approved leave.',
            '/leaves',
          ),
          this.metric(
            'pendingApprovals',
            'Pending approvals',
            pendingApprovals,
            'Approval requests awaiting action.',
            '/approvals',
            pendingApprovals ? 'warning' : 'good',
          ),
          ...(canViewPayrollCost
            ? [
                this.metric(
                  'grossPayroll',
                  'Finalized gross payroll',
                  payrollCost?._sum.grossEarnings?.toString() ?? '0',
                  'Aggregate finalized payroll; visible only with payroll permission.',
                  '/payroll',
                ),
              ]
            : []),
        ]),
        this.section('distribution', 'Workforce distribution', 'grid', 20, [
          this.chartWidget(
            'departmentDistribution',
            'Headcount by department',
            departmentGroups.map((group) => ({
              key: group.departmentId ?? 'unassigned',
              label: group.departmentId
                ? (departmentNames.get(group.departmentId) ??
                  'Unknown department')
                : 'Unassigned',
              value: group._count._all,
            })),
          ),
          this.chartWidget(
            'businessUnitDistribution',
            'Headcount by business unit',
            businessUnitGroups.map((group) => ({
              key: group.businessUnitId ?? 'unassigned',
              label: group.businessUnitId
                ? (businessUnitNames.get(group.businessUnitId) ??
                  'Unknown business unit')
                : 'Unassigned',
              value: group._count._all,
            })),
          ),
          this.chartWidget(
            'statusDistribution',
            'Employment status',
            statusGroups.map((group) => ({
              key: group.employmentStatus,
              label: group.employmentStatus,
              value: group._count._all,
            })),
          ),
        ]),
      ],
    };
  }

  private async buildAdminView(
    currentUser: AuthenticatedUser,
  ): Promise<DashboardView> {
    const startOfMonth = this.getStartOfMonth();
    const today = this.getTodayRange();

    const [
      activeEmployees,
      draftEmployees,
      employeesAddedThisMonth,
      activeUsers,
      pendingInvites,
      attendance,
      leave,
      payroll,
      timesheets,
      setup,
      dataQuality,
      recentActivity,
      distributionSection,
      analyticsSection,
    ] = await Promise.all([
      this.countEmployees(currentUser, {
        employmentStatus: EmployeeEmploymentStatus.ACTIVE,
      }),
      this.countEmployees(currentUser, { isDraftProfile: true }),
      this.countEmployees(currentUser, { createdAt: { gte: startOfMonth } }),
      this.prisma.user.count({
        where: { tenantId: currentUser.tenantId, status: UserStatus.ACTIVE },
      }),
      this.prisma.userInvitation.count({
        where: {
          tenantId: currentUser.tenantId,
          status: UserInvitationStatus.PENDING,
        },
      }),
      this.getAttendanceOperations(currentUser, today),
      this.getLeaveOperations(currentUser),
      this.getPayrollOperations(currentUser),
      this.getTimesheetOperations(currentUser),
      this.getTenantSetupHealth(currentUser),
      this.getDataQuality(currentUser),
      this.getRecentActivity(currentUser),
      this.buildWorkforceDistributionSection(currentUser, 15),
      this.buildOperationsAnalyticsSection(currentUser, 16),
    ]);

    const pendingApprovals =
      leave.pendingRequests +
      timesheets.pendingApproval +
      payroll.pendingRuns +
      payroll.openExceptions;

    return {
      key: 'admin',
      label: 'Admin',
      description: 'Tenant-wide operational overview and setup health.',
      icon: 'shield',
      visible: true,
      order: 10,
      badgeCount: pendingApprovals + dataQuality.totalWarnings,
      sections: [
        this.section('overview', 'Operational overview', 'grid', 10, [
          this.metric(
            'activeEmployees',
            'Active employees',
            activeEmployees,
            'Currently active employee records.',
            '/employees',
          ),
          this.metric(
            'draftEmployees',
            'Draft employees',
            draftEmployees,
            'Incomplete employee records.',
            '/employees',
            draftEmployees ? 'warning' : 'good',
          ),
          this.metric(
            'employeesAdded',
            'Added this month',
            employeesAddedThisMonth,
            'New employee records created this month.',
            '/employees',
          ),
          this.metric(
            'activeUsers',
            'Active users',
            activeUsers,
            'Users who can access this tenant.',
            '/users',
          ),
          this.metric(
            'pendingInvites',
            'Pending invitations',
            pendingInvites,
            'Invites that still need activation.',
            '/settings/access',
            pendingInvites ? 'warning' : 'good',
          ),
          this.metric(
            'pendingApprovals',
            'Pending process items',
            pendingApprovals,
            'Leave, payroll, and timesheet work waiting for action.',
            '/leaves/approvals',
            pendingApprovals ? 'warning' : 'good',
          ),
        ]),
        distributionSection,
        analyticsSection,
        this.section('attendance', 'Attendance operations', 'grid', 20, [
          this.summaryWidget(
            'attendanceToday',
            'Today attendance',
            'attendance-summary',
            attendance,
            '/attendance',
          ),
          this.exceptionWidget(
            'attendanceExceptions',
            'Attendance exceptions',
            attendance.exceptions,
            '/attendance',
          ),
        ]),
        this.section('leave', 'Leave operations', 'grid', 30, [
          this.summaryWidget(
            'leaveSummary',
            'Leave status',
            'leave-summary',
            leave,
            '/leaves',
          ),
          this.tableWidget(
            'upcomingLeaves',
            'Upcoming approved leaves',
            leave.upcomingRows,
            '/leaves',
          ),
        ]),
        this.section('payroll', 'Payroll operations', 'grid', 40, [
          this.summaryWidget(
            'payrollSummary',
            'Payroll readiness',
            'payroll-summary',
            payroll,
            '/payroll',
          ),
          this.exceptionWidget(
            'payrollExceptions',
            'Payroll exceptions',
            payroll.exceptionRows,
            '/payroll/runs',
          ),
        ]),
        this.section('timesheets', 'Timesheet operations', 'grid', 50, [
          this.summaryWidget(
            'timesheetSummary',
            'Timesheet status',
            'timesheet-summary',
            timesheets,
            '/timesheets',
          ),
          this.tableWidget(
            'timesheetQueue',
            'Timesheets awaiting approval',
            timesheets.approvalRows,
            '/timesheets/approvals',
          ),
        ]),
        this.section('setup', 'Tenant setup health', 'grid', 60, [
          this.kpiWidget('tenantSetup', 'Setup status', setup),
        ]),
        this.section('quality', 'Data quality warnings', 'list', 70, [
          this.insightWidget('dataQuality', 'Data quality', dataQuality.items),
        ]),
        this.section('activity', 'Recent activity', 'list', 80, [
          this.tableWidget(
            'recentActivity',
            'Recent changes',
            recentActivity,
            '/settings/audit',
          ),
        ]),
        this.section('actions', 'Quick actions', 'grid', 90, [
          this.quickActionsWidget(
            'adminActions',
            this.actions(currentUser, [
              this.action(
                'createEmployee',
                'Create employee',
                '/employees/new',
                'employees.create',
              ),
              this.action(
                'importEmployees',
                'Import employees',
                '/employees/import',
                'employees.import',
              ),
              this.action('users', 'Manage users', '/users', 'users.read'),
              this.action(
                'roles',
                'Roles and permissions',
                '/settings/access',
                'roles.read',
              ),
              this.action(
                'tenantSettings',
                'Tenant settings',
                '/settings/tenant',
                'tenant.settings.manage',
              ),
              this.action(
                'branding',
                'Branding',
                '/settings/branding',
                'branding.manage',
              ),
              this.action(
                'attendance',
                'Attendance',
                '/attendance',
                'attendance.read',
              ),
              this.action(
                'leaveApprovals',
                'Leave approvals',
                '/leaves/approvals',
                'leave-requests.approve',
              ),
              this.action(
                'payrollRuns',
                'Payroll runs',
                '/payroll/runs',
                'payroll-runs.read',
              ),
              this.action(
                'timesheetApprovals',
                'Timesheet approvals',
                '/timesheets/approvals',
                'timesheets.approve',
              ),
              this.action(
                'customization',
                'Customization',
                '/settings/customization',
                'customization.access',
              ),
            ]),
          ),
        ]),
      ],
    };
  }

  private async buildHrView(
    currentUser: AuthenticatedUser,
  ): Promise<DashboardView> {
    const startOfMonth = this.getStartOfMonth();
    const confirmationCutoff = new Date();
    confirmationCutoff.setDate(confirmationCutoff.getDate() + 30);
    const today = this.getTodayRange();

    const [
      activeEmployees,
      newHires,
      upcomingJoining,
      probationEmployees,
      confirmationDue,
      attendance,
      leave,
      payroll,
      timesheets,
      missingDocuments,
      noManager,
      lifecycleRows,
      hrSignals,
      hrAnalyticsSection,
    ] = await Promise.all([
      this.countEmployees(currentUser, {
        employmentStatus: EmployeeEmploymentStatus.ACTIVE,
      }),
      this.countEmployees(currentUser, { hireDate: { gte: startOfMonth } }),
      this.countEmployees(currentUser, { hireDate: { gte: new Date() } }),
      this.countEmployees(currentUser, {
        employmentStatus: EmployeeEmploymentStatus.PROBATION,
      }),
      this.countEmployees(currentUser, {
        employmentStatus: EmployeeEmploymentStatus.PROBATION,
        confirmationDate: { lte: confirmationCutoff },
      }),
      this.getAttendanceOperations(currentUser, today),
      this.getLeaveOperations(currentUser, true),
      this.getPayrollOperations(currentUser),
      this.getTimesheetOperations(currentUser),
      this.countEmployees(currentUser, { documentLinks: { none: {} } }),
      this.countEmployees(currentUser, { managerEmployeeId: null }),
      this.getEmployeeLifecycleRows(currentUser, confirmationCutoff),
      this.getWorkflowSignals(currentUser),
      this.buildOperationsAnalyticsSection(
        currentUser,
        15,
        'Leave and attendance analytics',
      ),
    ]);

    const pendingHrWork =
      leave.hrPendingSteps +
      attendance.exceptions.length +
      missingDocuments +
      payroll.missingSetup +
      timesheets.missingTimesheets;

    return {
      key: 'hr',
      label: 'HR',
      description: 'Employee lifecycle, compliance, and HR work queues.',
      icon: 'users',
      visible: true,
      order: 20,
      badgeCount: pendingHrWork,
      sections: [
        this.section('overview', 'HR operations overview', 'grid', 10, [
          this.metric(
            'activeEmployees',
            'Active employees',
            activeEmployees,
            'Active workforce.',
            '/employees',
          ),
          this.metric(
            'newHires',
            'New hires this month',
            newHires,
            'Employees hired this month.',
            '/employees',
          ),
          this.metric(
            'upcomingJoining',
            'Upcoming joining',
            upcomingJoining,
            'Employees with future hire dates.',
            '/employees',
            upcomingJoining ? 'warning' : 'good',
          ),
          this.metric(
            'confirmationDue',
            'Confirmations due',
            confirmationDue,
            'Probation confirmations due within 30 days.',
            '/employees',
            confirmationDue ? 'warning' : 'good',
          ),
          this.metric(
            'probationEmployees',
            'In probation',
            probationEmployees,
            'Employees currently in probation.',
            '/employees',
          ),
          this.metric(
            'pendingHrWork',
            'HR work items',
            pendingHrWork,
            'Items requiring HR attention.',
            '/leaves/approvals',
            pendingHrWork ? 'warning' : 'good',
          ),
          this.metric(
            'pendingClaims',
            'Pending claims',
            hrSignals.claims,
            'Submitted claims awaiting approval.',
            '/claims',
            hrSignals.claims ? 'warning' : 'good',
          ),
          this.metric(
            'pendingBenefits',
            'Pending benefit approvals',
            hrSignals.benefitApprovals,
            'Benefit actions waiting in Approvals.',
            '/approvals',
            hrSignals.benefitApprovals ? 'warning' : 'good',
          ),
        ]),
        hrAnalyticsSection,
        this.section('lifecycle', 'Employee lifecycle', 'table', 20, [
          this.tableWidget(
            'lifecycleRows',
            'Upcoming and probation employees',
            lifecycleRows,
            '/employees',
          ),
        ]),
        this.section('attendance', 'Attendance and availability', 'grid', 30, [
          this.summaryWidget(
            'attendance',
            'Today attendance',
            'attendance-summary',
            attendance,
            '/attendance',
          ),
          this.tableWidget(
            'upcomingLeaves',
            'Upcoming leave',
            leave.upcomingRows,
            '/leaves',
          ),
        ]),
        this.section('leave', 'Leave management', 'grid', 40, [
          this.summaryWidget(
            'leave',
            'Leave requests',
            'leave-summary',
            leave,
            '/leaves/approvals',
          ),
        ]),
        this.section('payroll', 'Payroll readiness', 'grid', 50, [
          this.summaryWidget(
            'payroll',
            'Payroll-impacting gaps',
            'payroll-summary',
            payroll,
            '/payroll',
          ),
        ]),
        this.section('timesheets', 'Timesheet review', 'grid', 60, [
          this.summaryWidget(
            'timesheets',
            'Timesheet review',
            'timesheet-summary',
            timesheets,
            '/timesheets/approvals',
          ),
        ]),
        this.section('documents', 'Document compliance', 'list', 70, [
          this.insightWidget('documents', 'Document gaps', [
            this.row(
              'missingDocuments',
              'Employees with no documents',
              missingDocuments,
              '/employees',
              missingDocuments ? 'warning' : 'good',
            ),
            this.row(
              'noManager',
              'Employees without reporting manager',
              noManager,
              '/employees',
              noManager ? 'warning' : 'good',
            ),
          ]),
        ]),
        this.section('actions', 'Quick actions', 'grid', 80, [
          this.quickActionsWidget(
            'hrActions',
            this.actions(currentUser, [
              this.action(
                'createEmployee',
                'Create employee',
                '/employees/new',
                'employees.create',
              ),
              this.action(
                'importEmployees',
                'Import employees',
                '/employees/import',
                'employees.import',
              ),
              this.action(
                'reviewLeave',
                'Review leave approvals',
                '/leaves/approvals',
                'leave-requests.approve',
              ),
              this.action(
                'documents',
                'Review documents',
                '/employees',
                'documents.read',
              ),
              this.action(
                'attendance',
                'Review attendance',
                '/attendance',
                'attendance.read',
              ),
              this.action(
                'leavePolicies',
                'Leave policies',
                '/settings/leave-policies',
                'leave-policies.read',
              ),
              this.action(
                'payrollSetup',
                'Payroll setup',
                '/payroll/compensation',
                'compensation.read',
              ),
            ]),
          ),
        ]),
      ],
    };
  }

  private async buildManagerView(
    currentUser: AuthenticatedUser,
    managerEmployeeId: string | null,
  ): Promise<DashboardView> {
    const teamWhere = managerEmployeeId
      ? this.employeeBaseWhere(currentUser, { managerEmployeeId })
      : this.employeeScopedWhere(currentUser, { id: '__none__' });
    const today = this.getTodayRange();
    const [
      directReports,
      teamAttendance,
      teamLeaves,
      timesheets,
      pendingLeaveApprovalSteps,
      directReportRows,
      teamDataQuality,
      teamSignals,
    ] = await Promise.all([
      this.prisma.employee.count({ where: teamWhere }),
      this.getAttendanceOperations(currentUser, today, teamWhere),
      this.getLeaveOperations(currentUser, false, teamWhere),
      this.getTimesheetOperations(currentUser, teamWhere),
      this.prisma.leaveApprovalStep.count({
        where: {
          tenantId: currentUser.tenantId,
          status: LeaveApprovalStepStatus.PENDING,
          approverUserId: currentUser.userId,
        },
      }),
      this.getDirectReportRows(teamWhere),
      this.getDataQuality(currentUser, teamWhere),
      this.getWorkflowSignals(currentUser, teamWhere),
    ]);

    const pendingWork =
      pendingLeaveApprovalSteps +
      timesheets.pendingApproval +
      teamAttendance.exceptions.length;

    return {
      key: 'manager',
      label: 'Manager',
      description: 'Team approvals, attendance, leave, and timesheet status.',
      icon: 'briefcase',
      visible: true,
      order: 30,
      badgeCount: pendingWork,
      sections: [
        this.section('overview', 'Team overview', 'grid', 10, [
          this.metric(
            'directReports',
            'Direct reports',
            directReports,
            'Employees reporting to you.',
            '/employees',
          ),
          this.metric(
            'pendingApprovals',
            'Pending approvals',
            pendingWork,
            'Team work waiting for action.',
            '/leaves/approvals',
            pendingWork ? 'warning' : 'good',
          ),
          this.metric(
            'teamCheckedIn',
            'Checked in today',
            teamAttendance.checkedIn,
            'Team members with attendance today.',
            '/attendance/team',
          ),
          this.metric(
            'teamAbsent',
            'Absent today',
            teamAttendance.absent,
            'Direct reports scheduled to work today with no attendance.',
            '/attendance/team',
            teamAttendance.absent ? 'warning' : 'good',
          ),
          this.metric(
            'teamOnLeave',
            'On leave today',
            teamLeaves.currentlyOnLeave,
            'Team members on approved leave.',
            '/leaves',
          ),
          this.metric(
            'timesheetsPending',
            'Timesheets pending',
            timesheets.pendingApproval,
            'Timesheets awaiting your action.',
            '/timesheets/approvals',
            timesheets.pendingApproval ? 'warning' : 'good',
          ),
          this.metric(
            'teamClaims',
            'Team claims pending',
            teamSignals.claims,
            'Submitted claims from direct reports.',
            '/claims',
            teamSignals.claims ? 'warning' : 'good',
          ),
        ]),
        this.section('attendance', 'Team attendance', 'grid', 20, [
          this.summaryWidget(
            'attendance',
            'Team attendance snapshot',
            'attendance-summary',
            teamAttendance,
            '/attendance/team',
          ),
        ]),
        this.section('leave', 'Team leaves', 'grid', 30, [
          this.summaryWidget(
            'leave',
            'Team leave requests',
            'leave-summary',
            teamLeaves,
            '/leaves/approvals',
          ),
          this.tableWidget(
            'upcomingTeamLeaves',
            'Upcoming team leaves',
            teamLeaves.upcomingRows,
            '/leaves',
          ),
        ]),
        this.section('timesheets', 'Team timesheets', 'grid', 40, [
          this.summaryWidget(
            'timesheets',
            'Team timesheet completion',
            'timesheet-summary',
            timesheets,
            '/timesheets/approvals',
          ),
          this.tableWidget(
            'timesheetQueue',
            'Timesheet approval queue',
            timesheets.approvalRows,
            '/timesheets/approvals',
          ),
        ]),
        this.section('reports', 'Direct reports', 'table', 50, [
          this.tableWidget(
            'directReports',
            'Direct reports',
            directReportRows,
            '/employees',
          ),
        ]),
        this.section('quality', 'Team data quality', 'list', 60, [
          this.insightWidget(
            'teamQuality',
            'Team data quality',
            teamDataQuality.items,
          ),
        ]),
        this.section('actions', 'Quick actions', 'grid', 70, [
          this.quickActionsWidget(
            'managerActions',
            this.actions(currentUser, [
              this.action(
                'leaveApprovals',
                'Review leave approvals',
                '/leaves/approvals',
                'leave-requests.approve',
              ),
              this.action(
                'timesheets',
                'Review timesheets',
                '/timesheets/approvals',
                'timesheets.approve',
              ),
              this.action(
                'teamEmployees',
                'Open team employees',
                '/employees',
                'employees.read',
              ),
              this.action(
                'teamAttendance',
                'Open team attendance',
                '/attendance/team',
                'attendance.read',
              ),
              this.action(
                'leave',
                'Open leave requests',
                '/leaves',
                'leave-requests.read',
              ),
            ]),
          ),
        ]),
      ],
    };
  }

  private async buildEmployeeView(
    currentUser: AuthenticatedUser,
    employee: CurrentEmployee | null,
  ): Promise<DashboardView> {
    const today = this.getTodayRange();
    const isOffered = (feature: TenantFeatureKey) =>
      this.entitlements.isOffered(currentUser.tenantId, [feature]);
    /*
     * WP-13.S1: decide first what this caller may be shown, then query only
     * that. A section the plan does not sell, or a privilege the caller does
     * not hold, costs no queries and leaves no link behind.
     */
    const scope = await resolveEmployeeWorkspaceScope(currentUser, {
      privileged: this.hasPrivilegedRole(currentUser),
      isOffered,
    });
    const needsSignals =
      scope.claims || scope.loans || scope.benefits || scope.leave;
    const [
      attendance,
      leave,
      timesheets,
      documents,
      tasks,
      latestPayslip,
      selfSignals,
      approvals,
      notices,
    ] = await Promise.all([
      employee && scope.attendance
        ? this.getMyAttendance(currentUser, employee.id, today)
        : { todayStatus: 'No linked employee', recentRows: [] },
      employee && scope.leave
        ? this.getMyLeave(currentUser, employee.id)
        : { balanceRows: [], pendingRequests: 0, upcomingRows: [] },
      employee && scope.timesheets
        ? this.getMyTimesheets(currentUser, employee.id)
        : { currentStatus: 'No linked employee', recentRows: [] },
      employee
        ? this.prisma.documentLink.count({
            where: {
              tenantId: currentUser.tenantId,
              employeeId: employee.id,
            },
          })
        : 0,
      scope.onboarding
        ? this.prisma.onboardingTask.count({
            where: {
              tenantId: currentUser.tenantId,
              assignedUserId: currentUser.userId,
              status: {
                in: [
                  OnboardingTaskStatus.PENDING,
                  OnboardingTaskStatus.IN_PROGRESS,
                ],
              },
            },
          })
        : 0,
      employee && scope.payroll
        ? this.prisma.payslip.findFirst({
            where: {
              tenantId: currentUser.tenantId,
              employeeId: employee.id,
              status: PayslipStatus.PUBLISHED,
            },
            orderBy: { publishedAt: 'desc' },
            select: { id: true, payslipNumber: true, publishedAt: true },
          })
        : null,
      employee && needsSignals
        ? this.getWorkflowSignals(currentUser, { id: employee.id })
        : {
            claims: 0,
            loans: 0,
            benefits: 0,
            benefitApprovals: 0,
            upcomingHolidays: 0,
          },
      scope.approvals
        ? this.getMyPendingApprovals(currentUser, isOffered)
        : { total: 0, rows: [] },
      scope.notices ? this.getMyNotices(currentUser) : { unread: 0, rows: [] },
    ]);

    const profileGaps = employee
      ? this.getProfileGaps(employee)
      : ['employee link'];
    const pendingRequests =
      (employee && scope.leave ? leave.pendingRequests : 0) + tasks;

    const sections: DashboardSection[] = [
      this.section('snapshot', 'My snapshot', 'grid', 10, [
        this.metric(
          'profile',
          'Profile gaps',
          profileGaps.length,
          'Missing profile fields to complete.',
          '/my-profile',
          profileGaps.length ? 'warning' : 'good',
        ),
        ...(scope.leave || scope.onboarding
          ? [
              this.metric(
                'pendingRequests',
                'Pending requests',
                pendingRequests,
                'Leave requests and tasks waiting.',
                scope.leave ? '/leaves' : '/onboarding',
                pendingRequests ? 'warning' : 'good',
              ),
            ]
          : []),
        this.metric(
          'documents',
          'Documents uploaded',
          documents,
          'Documents linked to your employee record.',
          '/my-profile',
        ),
        this.profileWidget(employee, profileGaps),
      ]),
    ];

    if (scope.approvals) {
      sections.push(
        this.section('approvals', 'My approvals', 'list', 15, [
          this.insightWidget('approvals', 'Waiting for your decision', [
            ...approvals.rows,
            ...(approvals.total > approvals.rows.length
              ? [
                  this.row(
                    'approvals-more',
                    'More approvals waiting',
                    approvals.total - approvals.rows.length,
                    '/approvals',
                    'warning',
                  ),
                ]
              : []),
          ]),
        ]),
      );
    }
    if (scope.attendance) {
      sections.push(
        this.section('attendance', 'My attendance', 'grid', 20, [
          this.summaryWidget(
            'attendance',
            'Today attendance',
            'attendance-summary',
            attendance,
            '/attendance',
          ),
          this.tableWidget(
            'recentAttendance',
            'Recent attendance',
            attendance.recentRows,
            '/attendance',
          ),
        ]),
      );
    }
    if (scope.leave) {
      sections.push(
        this.section('leave', 'My leaves', 'grid', 30, [
          this.summaryWidget(
            'leave',
            'Leave balance and requests',
            'leave-summary',
            leave,
            '/leaves',
          ),
          this.tableWidget(
            'upcomingLeave',
            'Upcoming leave',
            leave.upcomingRows,
            '/leaves',
          ),
        ]),
      );
    }
    if (scope.timesheets) {
      sections.push(
        this.section('timesheets', 'My timesheets', 'grid', 40, [
          this.summaryWidget(
            'timesheets',
            'Timesheet status',
            'timesheet-summary',
            timesheets,
            '/timesheets',
          ),
          this.tableWidget(
            'recentTimesheets',
            'Recent timesheets',
            timesheets.recentRows,
            '/timesheets',
          ),
        ]),
      );
    }
    if (scope.payroll) {
      sections.push(
        this.section('payroll', 'My payroll', 'grid', 50, [
          this.summaryWidget(
            'payslip',
            'Latest payslip',
            'payroll-summary',
            {
              latestPayslip: latestPayslip
                ? `${latestPayslip.payslipNumber} published ${latestPayslip.publishedAt?.toISOString().slice(0, 10) ?? ''}`.trim()
                : 'No published payslip',
            },
            '/me/payslips',
          ),
        ]),
      );
    }
    const requestMetrics = [
      scope.claims
        ? this.metric(
            'claims',
            'Open claims',
            selfSignals.claims,
            'Claims still in progress.',
            '/claims',
          )
        : null,
      scope.loans
        ? this.metric(
            'loans',
            'Active or pending loans',
            selfSignals.loans,
            'Loan requests and active loans.',
            '/loans',
          )
        : null,
      scope.benefits
        ? this.metric(
            'benefits',
            'Active benefits',
            selfSignals.benefits,
            'Benefits currently assigned to you.',
            '/benefits',
          )
        : null,
      scope.leave
        ? this.metric(
            'holidays',
            'Upcoming holidays',
            selfSignals.upcomingHolidays,
            'Active holidays in the next 90 days.',
          )
        : null,
    ].filter((widget): widget is DashboardWidget => widget !== null);
    if (requestMetrics.length) {
      sections.push(
        this.section(
          'requests',
          'My benefits and requests',
          'grid',
          55,
          requestMetrics,
        ),
      );
    }
    sections.push(
      this.section('tasks', 'My tasks', 'list', 60, [
        this.insightWidget('tasks', 'Action items', [
          ...profileGaps.map((gap) =>
            this.row(
              `gap-${gap}`,
              `Complete ${gap}`,
              1,
              '/my-profile',
              'warning',
            ),
          ),
          ...(scope.onboarding
            ? [
                this.row(
                  'tasks',
                  'Assigned onboarding tasks',
                  tasks,
                  '/onboarding',
                  tasks ? 'warning' : 'good',
                ),
              ]
            : []),
        ]),
      ]),
    );
    if (scope.notices) {
      sections.push(
        this.section('notices', 'Announcements and notices', 'list', 65, [
          this.insightWidget(
            'notices',
            'Latest notices',
            notices.rows.length ? notices.rows : [],
          ),
        ]),
      );
    }
    sections.push(
      this.section('actions', 'Quick actions', 'grid', 70, [
        this.quickActionsWidget(
          'employeeActions',
          this.actions(currentUser, [
            this.action('profile', 'View profile', '/my-profile'),
            ...(scope.attendance
              ? [
                  this.action(
                    'attendance',
                    'View attendance',
                    '/attendance',
                    'attendance.read',
                  ),
                ]
              : []),
            ...(scope.leave
              ? [
                  this.action(
                    'requestLeave',
                    'Request leave',
                    '/leaves/new',
                    'leave-requests.create',
                  ),
                ]
              : []),
            ...(scope.timesheets
              ? [
                  this.action(
                    'timesheets',
                    'Submit timesheet',
                    '/timesheets',
                    'timesheets.write',
                  ),
                ]
              : []),
            this.action(
              'documents',
              'Upload documents',
              '/my-profile',
              'documents.upload',
            ),
            ...(scope.payroll
              ? [
                  this.action(
                    'payslips',
                    'View payslips',
                    '/me/payslips',
                    'payslips.read-own',
                  ),
                ]
              : []),
          ]),
        ),
      ]),
    );

    return {
      key: 'employee',
      label: 'Employee',
      description: 'Self-service snapshot, requests, documents, and tasks.',
      icon: 'user',
      visible: true,
      order: 40,
      badgeCount: profileGaps.length + pendingRequests + approvals.total,
      sections,
    };
  }

  /**
   * Approval assignments waiting on this caller, newest first. Composed from
   * the existing approval tables with the caller's own user id — the same
   * predicate `ApprovalsService.list({ view: 'pending' })` uses — and without
   * requests from a module the plan does not sell.
   */
  private async getMyPendingApprovals(
    currentUser: AuthenticatedUser,
    isOffered: (feature: TenantFeatureKey) => Promise<boolean>,
  ) {
    const hiddenModules = await approvalModulesNotOffered(
      ENTITLEMENT_GATED_MODULES,
      isOffered,
    );
    const pending = await this.approvals.listPendingForUser(currentUser, {
      take: 5,
      excludeModuleKeys: hiddenModules,
    });
    return {
      total: pending.total,
      rows: pending.items.map((item) =>
        this.row(
          item.assignmentId,
          item.requestNumber
            ? `${item.requestNumber} · ${item.title}`
            : item.title,
          'Review',
          `/approvals/${item.approvalId}`,
          'warning',
        ),
      ),
    };
  }

  /**
   * Announcements-equivalent notices. There is no announcement model yet (a
   * dedicated one needs schema, a later WP-13 slice), so the workspace shows
   * the caller's own SYSTEM-category inbox items — tenant-scoped and addressed
   * to this user only.
   */
  private async getMyNotices(currentUser: AuthenticatedUser) {
    const base: Prisma.NotificationWhereInput = {
      tenantId: currentUser.tenantId,
      recipientUserId: currentUser.userId,
      category: NotificationEventCategory.SYSTEM,
      status: {
        notIn: [NotificationStatus.ARCHIVED, NotificationStatus.DISMISSED],
      },
    };
    const [unread, rows] = await Promise.all([
      this.prisma.notification.count({
        where: { ...base, status: NotificationStatus.UNREAD },
      }),
      this.prisma.notification.findMany({
        where: base,
        orderBy: { createdAtUtc: 'desc' },
        take: 5,
        select: { id: true, title: true, status: true },
      }),
    ]);
    return {
      unread,
      rows: rows.map((notice) =>
        this.row(
          notice.id,
          notice.title,
          notice.status === NotificationStatus.UNREAD ? 'New' : 'Read',
          '/inbox',
          notice.status === NotificationStatus.UNREAD ? 'warning' : 'neutral',
        ),
      ),
    };
  }

  private async getWorkflowSignals(
    currentUser: AuthenticatedUser,
    employeeWhere?: Prisma.EmployeeWhereInput,
  ) {
    const employeeFilter = employeeWhere ? { employee: employeeWhere } : {};
    const holidayEnd = new Date();
    holidayEnd.setDate(holidayEnd.getDate() + 90);
    const [claims, loans, benefits, benefitApprovals, upcomingHolidays] =
      await Promise.all([
        this.prisma.claimRequest.count({
          where: {
            tenantId: currentUser.tenantId,
            ...employeeFilter,
            status: {
              in: [
                ClaimRequestStatus.SUBMITTED,
                ClaimRequestStatus.MANAGER_APPROVED,
                ClaimRequestStatus.PAYROLL_APPROVED,
              ],
            },
          },
        }),
        this.prisma.loanRequest.count({
          where: {
            tenantId: currentUser.tenantId,
            ...employeeFilter,
            status: {
              in: [LoanRequestStatus.SUBMITTED, LoanRequestStatus.ACTIVE],
            },
          },
        }),
        this.prisma.employeeBenefitAssignment.count({
          where: {
            tenantId: currentUser.tenantId,
            ...employeeFilter,
            status: EmployeeBenefitStatus.ACTIVE,
          },
        }),
        this.prisma.approvalRequest.count({
          where: {
            tenantId: currentUser.tenantId,
            moduleKey: 'benefits',
            status: ApprovalRequestStatus.PENDING,
            ...(employeeWhere ? { submittedForEmployee: employeeWhere } : {}),
          },
        }),
        this.prisma.holiday.count({
          where: {
            tenantId: currentUser.tenantId,
            isActive: true,
            holidayDate: { gte: new Date(), lte: holidayEnd },
          },
        }),
      ]);
    return { claims, loans, benefits, benefitApprovals, upcomingHolidays };
  }

  private async getAttendanceOperations(
    currentUser: AuthenticatedUser,
    today: { start: Date; end: Date },
    employeeWhere?: Prisma.EmployeeWhereInput,
  ) {
    const baseWhere: Prisma.AttendanceEntryWhereInput = {
      tenantId: currentUser.tenantId,
      date: { gte: today.start, lt: today.end },
      ...(employeeWhere ? { employee: employeeWhere } : {}),
    };
    const scopedEmployeeWhere =
      employeeWhere ?? this.employeeScopedWhere(currentUser);
    /*
     * Absence is measured against the work calendar, not against headcount.
     *
     * Counting every employee without an attendance row as absent reported the
     * whole workforce absent on weekends and holidays, and raised the same
     * number as an attendance exception needing review - on the first screen a
     * customer sees, while the check-in button on the same day already said the
     * date was a scheduled off day (BUG-2008). Whoever the calendar excuses is
     * neither present nor absent.
     */
    const { expectedEmployeeIds, nonWorkingEmployeeIds } =
      await this.attendanceService.resolveAttendanceExpectation(
        currentUser.tenantId,
        this.toAttendanceDate(today.start),
        scopedEmployeeWhere,
      );
    const [entries, checkedIn, late, missingCheckout, onLeave] =
      await Promise.all([
        this.prisma.attendanceEntry.findMany({
          where: baseWhere,
          distinct: ['employeeId'],
          select: { employeeId: true },
        }),
        this.prisma.attendanceEntry.count({
          where: { ...baseWhere, checkIn: { not: null } },
        }),
        this.prisma.attendanceEntry.count({
          where: {
            ...baseWhere,
            OR: [
              { status: AttendanceEntryStatus.LATE },
              { isLateCheckIn: true },
            ],
          },
        }),
        this.prisma.attendanceEntry.count({
          where: {
            ...baseWhere,
            OR: [
              { status: AttendanceEntryStatus.MISSED_CHECK_OUT },
              { checkIn: { not: null }, checkOut: null },
            ],
          },
        }),
        this.prisma.attendanceEntry.count({
          where: { ...baseWhere, status: AttendanceEntryStatus.ON_LEAVE },
        }),
      ]);
    const attendedEmployeeIds = new Set(
      entries.map((entry) => entry.employeeId),
    );
    const absent = expectedEmployeeIds.filter(
      (employeeId) => !attendedEmployeeIds.has(employeeId),
    ).length;
    const nonWorking = nonWorkingEmployeeIds.length;
    const exceptions = [
      this.row(
        'absent',
        'Absent employees',
        absent,
        '/attendance',
        absent > 0 ? 'warning' : 'good',
      ),
      this.row(
        'late',
        'Late arrivals',
        late,
        '/attendance',
        late ? 'warning' : 'good',
      ),
      this.row(
        'missingCheckout',
        'Missing check-outs',
        missingCheckout,
        '/attendance',
        missingCheckout ? 'warning' : 'good',
      ),
    ];

    return {
      checkedIn,
      absent,
      late,
      missingCheckout,
      onLeave,
      /*
       * Reported alongside the rest so the tile can say "nobody was expected
       * today" rather than showing four zeroes that read as missing data.
       */
      nonWorking,
      exceptions,
    };
  }

  /**
   * The attendance date for the day this dashboard is reporting on.
   *
   * Attendance dates are stored as UTC midnight of the business date, while
   * `getTodayRange` produces server-local midnight. Rebuilding the date from
   * the local calendar components keeps the schedule lookup on exactly the day
   * the rest of the tile is counting; deriving it from the instant would land a
   * day out for any server west of Greenwich. That the dashboard uses the
   * server's day rather than the tenant's is pre-existing and deliberately not
   * changed here - the two halves of the tile must at least agree with each
   * other.
   */
  private toAttendanceDate(localDayStart: Date) {
    return new Date(
      Date.UTC(
        localDayStart.getFullYear(),
        localDayStart.getMonth(),
        localDayStart.getDate(),
      ),
    );
  }

  private async getLeaveOperations(
    currentUser: AuthenticatedUser,
    includeHrQueue = false,
    employeeWhere?: Prisma.EmployeeWhereInput,
  ) {
    const today = this.getTodayRange();
    const requestWhere: Prisma.LeaveRequestWhereInput = {
      tenantId: currentUser.tenantId,
      ...(employeeWhere ? { employee: employeeWhere } : {}),
    };
    const [
      pendingRequests,
      currentlyOnLeave,
      upcoming,
      byStatus,
      hrPendingSteps,
    ] = await Promise.all([
      this.prisma.leaveRequest.count({
        where: { ...requestWhere, status: LeaveRequestStatus.PENDING },
      }),
      this.prisma.leaveRequest.count({
        where: {
          ...requestWhere,
          status: LeaveRequestStatus.APPROVED,
          startDate: { lte: today.end },
          endDate: { gte: today.start },
        },
      }),
      this.prisma.leaveRequest.findMany({
        where: {
          ...requestWhere,
          status: LeaveRequestStatus.APPROVED,
          startDate: { gte: today.start },
        },
        orderBy: { startDate: 'asc' },
        take: 5,
        select: {
          id: true,
          startDate: true,
          endDate: true,
          employee: {
            select: {
              employeeCode: true,
              firstName: true,
              lastName: true,
            },
          },
          leaveType: { select: { name: true } },
        },
      }),
      this.prisma.leaveRequest.groupBy({
        by: ['status'],
        where: requestWhere,
        _count: { _all: true },
      }),
      includeHrQueue
        ? this.prisma.leaveApprovalStep.count({
            where: {
              tenantId: currentUser.tenantId,
              status: LeaveApprovalStepStatus.PENDING,
              approverType: ApprovalActorType.HR,
            },
          })
        : 0,
    ]);

    return {
      pendingRequests,
      currentlyOnLeave,
      upcomingApproved: upcoming.length,
      hrPendingSteps,
      byStatus: byStatus.map((item) => ({
        label: item.status,
        value: item._count._all,
      })),
      upcomingRows: upcoming.map((request) => ({
        id: request.id,
        employee: this.employeeName(request.employee),
        leaveType: request.leaveType.name,
        date: `${request.startDate.toISOString().slice(0, 10)} to ${request.endDate.toISOString().slice(0, 10)}`,
        href: '/leaves',
      })),
    };
  }

  private async getPayrollOperations(currentUser: AuthenticatedUser) {
    const employeeScope = this.employeeScopedWhere(currentUser);
    const [
      period,
      pendingRuns,
      openExceptions,
      criticalExceptions,
      missingSetup,
    ] = await Promise.all([
      this.prisma.payrollPeriod.findFirst({
        where: {
          tenantId: currentUser.tenantId,
          periodStart: { lte: new Date() },
          periodEnd: { gte: new Date() },
        },
        orderBy: { periodStart: 'desc' },
        select: { id: true, name: true, status: true },
      }),
      this.prisma.payrollRun.count({
        where: {
          tenantId: currentUser.tenantId,
          status: {
            in: [
              PayrollRunStatus.DRAFT,
              PayrollRunStatus.CALCULATING,
              PayrollRunStatus.CALCULATED,
              PayrollRunStatus.REVIEWED,
              PayrollRunStatus.FAILED,
            ],
          },
        },
      }),
      this.prisma.payrollException.count({
        where: { tenantId: currentUser.tenantId, isResolved: false },
      }),
      this.prisma.payrollException.findMany({
        where: {
          tenantId: currentUser.tenantId,
          isResolved: false,
          severity: {
            in: [
              PayrollExceptionSeverity.ERROR,
              PayrollExceptionSeverity.WARNING,
            ],
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 5,
        select: { id: true, errorType: true, message: true, severity: true },
      }),
      this.prisma.employee.count({
        where: {
          ...employeeScope,
          employmentStatus: EmployeeEmploymentStatus.ACTIVE,
          compensations: { none: { payrollStatus: PayrollStatus.ACTIVE } },
        },
      }),
    ]);

    return {
      currentPeriod: period?.name ?? 'No active period',
      currentPeriodStatus: period?.status ?? 'Not configured',
      pendingRuns,
      openExceptions,
      missingSetup,
      exceptionRows: criticalExceptions.map((exception) => ({
        id: exception.id,
        type: exception.errorType,
        message: exception.message,
        severity: exception.severity,
        href: '/payroll/runs',
      })),
    };
  }

  private async getTimesheetOperations(
    currentUser: AuthenticatedUser,
    employeeWhere?: Prisma.EmployeeWhereInput,
  ) {
    const where: Prisma.TimesheetWhereInput = {
      tenantId: currentUser.tenantId,
      ...(employeeWhere ? { employee: employeeWhere } : {}),
    };
    const [pendingSubmission, pendingApproval, submitted, approvalRows] =
      await Promise.all([
        this.prisma.timesheet.count({
          where: { ...where, status: TimesheetStatus.DRAFT },
        }),
        this.prisma.timesheet.count({
          where: { ...where, status: TimesheetStatus.SUBMITTED },
        }),
        this.prisma.timesheet.count({
          where: { ...where, status: TimesheetStatus.SUBMITTED },
        }),
        this.prisma.timesheet.findMany({
          where: { ...where, status: TimesheetStatus.SUBMITTED },
          orderBy: { submittedAt: 'asc' },
          take: 5,
          select: {
            id: true,
            periodStart: true,
            periodEnd: true,
            employee: {
              select: {
                employeeCode: true,
                firstName: true,
                lastName: true,
              },
            },
          },
        }),
      ]);

    return {
      pendingSubmission,
      pendingApproval,
      submitted,
      missingTimesheets: pendingSubmission,
      approvalRows: approvalRows.map((timesheet) => ({
        id: timesheet.id,
        employee: this.employeeName(timesheet.employee),
        period: `${timesheet.periodStart.toISOString().slice(0, 10)} to ${timesheet.periodEnd.toISOString().slice(0, 10)}`,
        href: '/timesheets/approvals',
      })),
    };
  }

  private async getMyAttendance(
    currentUser: AuthenticatedUser,
    employeeId: string,
    today: { start: Date; end: Date },
  ) {
    const [todayEntry, recent] = await Promise.all([
      this.prisma.attendanceEntry.findFirst({
        where: {
          tenantId: currentUser.tenantId,
          employeeId,
          date: { gte: today.start, lt: today.end },
        },
        select: { status: true, checkIn: true, checkOut: true },
      }),
      this.prisma.attendanceEntry.findMany({
        where: { tenantId: currentUser.tenantId, employeeId },
        orderBy: { date: 'desc' },
        take: 5,
        select: {
          id: true,
          date: true,
          status: true,
          checkIn: true,
          checkOut: true,
        },
      }),
    ]);

    return {
      todayStatus: todayEntry?.status ?? 'Not checked in',
      checkIn: todayEntry?.checkIn?.toISOString() ?? null,
      checkOut: todayEntry?.checkOut?.toISOString() ?? null,
      recentRows: recent.map((entry) => ({
        id: entry.id,
        date: entry.date.toISOString().slice(0, 10),
        status: entry.status,
        checkIn: entry.checkIn?.toISOString().slice(11, 16) ?? '-',
        checkOut: entry.checkOut?.toISOString().slice(11, 16) ?? '-',
      })),
    };
  }

  private async getMyLeave(currentUser: AuthenticatedUser, employeeId: string) {
    const today = this.getTodayRange();
    const [balances, pendingRequests, upcoming] = await Promise.all([
      this.prisma.leaveBalance.findMany({
        where: { tenantId: currentUser.tenantId, employeeId },
        select: {
          totalRemaining: true,
          leaveType: { select: { name: true } },
        },
      }),
      this.prisma.leaveRequest.count({
        where: {
          tenantId: currentUser.tenantId,
          employeeId,
          status: LeaveRequestStatus.PENDING,
        },
      }),
      this.prisma.leaveRequest.findMany({
        where: {
          tenantId: currentUser.tenantId,
          employeeId,
          startDate: { gte: today.start },
          status: LeaveRequestStatus.APPROVED,
        },
        orderBy: { startDate: 'asc' },
        take: 5,
        select: {
          id: true,
          startDate: true,
          endDate: true,
          leaveType: { select: { name: true } },
        },
      }),
    ]);

    return {
      balanceRows: balances.map((balance) => ({
        label: balance.leaveType.name,
        value: Number(balance.totalRemaining),
      })),
      pendingRequests,
      upcomingRows: upcoming.map((request) => ({
        id: request.id,
        leaveType: request.leaveType.name,
        date: `${request.startDate.toISOString().slice(0, 10)} to ${request.endDate.toISOString().slice(0, 10)}`,
        href: '/leaves',
      })),
    };
  }

  private async getMyTimesheets(
    currentUser: AuthenticatedUser,
    employeeId: string,
  ) {
    const recent = await this.prisma.timesheet.findMany({
      where: { tenantId: currentUser.tenantId, employeeId },
      orderBy: { periodStart: 'desc' },
      take: 5,
      select: {
        id: true,
        status: true,
        periodStart: true,
        periodEnd: true,
      },
    });

    return {
      currentStatus: recent[0]?.status ?? 'No timesheet',
      recentRows: recent.map((timesheet) => ({
        id: timesheet.id,
        period: `${timesheet.periodStart.toISOString().slice(0, 10)} to ${timesheet.periodEnd.toISOString().slice(0, 10)}`,
        status: timesheet.status,
        href: '/timesheets',
      })),
    };
  }

  private async getTenantSetupHealth(currentUser: AuthenticatedUser) {
    const [
      tenant,
      brandingCount,
      activeRoles,
      permissionCount,
      approvalMatrices,
      leavePolicies,
      attendancePolicy,
      payrollCalendars,
      documentTypes,
    ] = await Promise.all([
      this.prisma.tenant.findUnique({
        where: { id: currentUser.tenantId },
        select: { name: true, slug: true },
      }),
      this.prisma.tenantSetting.count({
        where: { tenantId: currentUser.tenantId, category: 'branding' },
      }),
      this.prisma.role.count({
        where: { tenantId: currentUser.tenantId, isActive: true },
      }),
      this.prisma.permission.count({
        where: { tenantId: currentUser.tenantId },
      }),
      this.prisma.approvalMatrix.count({
        where: { tenantId: currentUser.tenantId, isActive: true },
      }),
      this.prisma.leavePolicy.count({
        where: { tenantId: currentUser.tenantId, isActive: true },
      }),
      this.prisma.attendancePolicy.count({
        where: { tenantId: currentUser.tenantId },
      }),
      this.prisma.payrollCalendar.count({
        where: { tenantId: currentUser.tenantId, isActive: true },
      }),
      this.prisma.documentType.count({
        where: { tenantId: currentUser.tenantId, isActive: true },
      }),
    ]);

    const items = [
      this.setupItem(
        'tenantProfile',
        'Tenant profile configured',
        Boolean(tenant?.name && tenant.slug),
        '/settings/tenant',
      ),
      this.setupItem(
        'branding',
        'Branding configured',
        brandingCount > 0,
        '/settings/branding',
      ),
      this.setupItem(
        'roles',
        'Roles configured',
        activeRoles > 0,
        '/settings/access',
      ),
      this.setupItem(
        'permissions',
        'Permissions configured',
        permissionCount > 0,
        '/settings/access',
      ),
      this.setupItem(
        'approvalMatrices',
        'Approval matrices configured',
        approvalMatrices > 0,
        '/settings/approval-matrices',
      ),
      this.setupItem(
        'leavePolicies',
        'Leave policies configured',
        leavePolicies > 0,
        '/settings/leave-policies',
      ),
      this.setupItem(
        'attendancePolicy',
        'Attendance settings configured',
        attendancePolicy > 0,
        '/settings/attendance',
      ),
      this.setupItem(
        'payrollCalendars',
        'Payroll calendars configured',
        payrollCalendars > 0,
        '/settings/payroll',
      ),
      this.setupItem(
        'documentTypes',
        'Document types configured',
        documentTypes > 0,
        '/settings/documents',
      ),
    ];

    return {
      complete: items.filter((item) => item.status === 'good').length,
      total: items.length,
      items,
    };
  }

  private async getDataQuality(
    currentUser: AuthenticatedUser,
    where?: Prisma.EmployeeWhereInput,
  ) {
    const scopedWhere = where ?? this.employeeScopedWhere(currentUser);
    const [
      noManager,
      noOwner,
      noEmail,
      noDepartment,
      noDesignation,
      noLevel,
      noPayrollSetup,
      usersWithoutEmployee,
    ] = await Promise.all([
      this.prisma.employee.count({
        where: { ...scopedWhere, managerEmployeeId: null },
      }),
      this.prisma.employee.count({
        where: { ...scopedWhere, ownerUserId: null },
      }),
      this.prisma.employee.count({
        where: { ...scopedWhere, OR: [{ email: null }, { email: '' }] },
      }),
      this.prisma.employee.count({
        where: { ...scopedWhere, departmentId: null },
      }),
      this.prisma.employee.count({
        where: { ...scopedWhere, designationId: null },
      }),
      this.prisma.employee.count({
        where: { ...scopedWhere, employeeLevelId: null },
      }),
      this.prisma.employee.count({
        where: {
          ...scopedWhere,
          compensations: { none: { payrollStatus: PayrollStatus.ACTIVE } },
        },
      }),
      this.prisma.user.count({
        where: {
          tenantId: currentUser.tenantId,
          employee: null,
          isServiceAccount: false,
        },
      }),
    ]);

    const items = [
      this.row(
        'noManager',
        'Employees without reporting manager',
        noManager,
        '/employees',
        noManager ? 'warning' : 'good',
      ),
      this.row(
        'noOwner',
        'Employees without owner',
        noOwner,
        '/employees',
        noOwner ? 'warning' : 'good',
      ),
      this.row(
        'noEmail',
        'Employees missing work email',
        noEmail,
        '/employees',
        noEmail ? 'warning' : 'good',
      ),
      this.row(
        'noDepartment',
        'Employees missing department',
        noDepartment,
        '/employees',
        noDepartment ? 'warning' : 'good',
      ),
      this.row(
        'noDesignation',
        'Employees missing designation',
        noDesignation,
        '/employees',
        noDesignation ? 'warning' : 'good',
      ),
      this.row(
        'noLevel',
        'Employees missing employee level',
        noLevel,
        '/employees',
        noLevel ? 'warning' : 'good',
      ),
      this.row(
        'noPayrollSetup',
        'Employees missing payroll setup',
        noPayrollSetup,
        '/payroll/compensation',
        noPayrollSetup ? 'warning' : 'good',
      ),
      this.row(
        'usersWithoutEmployee',
        'Users not linked to employee records',
        usersWithoutEmployee,
        '/users',
        usersWithoutEmployee ? 'warning' : 'good',
      ),
    ];

    return {
      totalWarnings: items.reduce((sum, item) => sum + Number(item.value), 0),
      items,
    };
  }

  private async getRecentActivity(currentUser: AuthenticatedUser) {
    const [employeeChanges, leaveRequests, timesheets, payrollRuns] =
      await Promise.all([
        this.prisma.auditLog.findMany({
          where: { tenantId: currentUser.tenantId, entityType: 'Employee' },
          orderBy: { createdAt: 'desc' },
          take: 5,
          select: { id: true, action: true, entityId: true, createdAt: true },
        }),
        this.prisma.leaveRequest.findMany({
          where: { tenantId: currentUser.tenantId },
          orderBy: { createdAt: 'desc' },
          take: 3,
          select: { id: true, status: true, createdAt: true },
        }),
        this.prisma.timesheet.findMany({
          where: { tenantId: currentUser.tenantId },
          orderBy: { updatedAt: 'desc' },
          take: 3,
          select: { id: true, status: true, updatedAt: true },
        }),
        this.prisma.payrollRun.findMany({
          where: { tenantId: currentUser.tenantId },
          orderBy: { updatedAt: 'desc' },
          take: 3,
          select: { id: true, status: true, updatedAt: true },
        }),
      ]);

    return [
      ...employeeChanges.map((item) => ({
        id: item.id,
        type: 'Employee',
        label: item.action,
        date: item.createdAt.toISOString(),
        href: `/employees/${item.entityId}`,
      })),
      ...leaveRequests.map((item) => ({
        id: item.id,
        type: 'Leave',
        label: item.status,
        date: item.createdAt.toISOString(),
        href: '/leaves',
      })),
      ...timesheets.map((item) => ({
        id: item.id,
        type: 'Timesheet',
        label: item.status,
        date: item.updatedAt.toISOString(),
        href: '/timesheets',
      })),
      ...payrollRuns.map((item) => ({
        id: item.id,
        type: 'Payroll',
        label: item.status,
        date: item.updatedAt.toISOString(),
        href: '/payroll/runs',
      })),
    ]
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, 8);
  }

  private async getEmployeeLifecycleRows(
    currentUser: AuthenticatedUser,
    confirmationCutoff: Date,
  ) {
    const rows = await this.prisma.employee.findMany({
      where: this.employeeScopedWhere(currentUser, {
        OR: [
          { hireDate: { gte: new Date() } },
          {
            employmentStatus: EmployeeEmploymentStatus.PROBATION,
            confirmationDate: { lte: confirmationCutoff },
          },
        ],
      }),
      orderBy: { hireDate: 'asc' },
      take: 8,
      select: {
        id: true,
        employeeCode: true,
        firstName: true,
        lastName: true,
        hireDate: true,
        confirmationDate: true,
        employmentStatus: true,
        department: { select: { name: true } },
        designation: { select: { name: true } },
      },
    });

    return rows.map((employee) => ({
      id: employee.id,
      code: employee.employeeCode,
      employee: this.employeeName(employee),
      department: employee.department?.name ?? '-',
      designation: employee.designation?.name ?? '-',
      hireDate: employee.hireDate.toISOString().slice(0, 10),
      confirmationDate:
        employee.confirmationDate?.toISOString().slice(0, 10) ?? '-',
      status: employee.employmentStatus,
      href: `/employees/${employee.id}`,
    }));
  }

  private async getDirectReportRows(where: Prisma.EmployeeWhereInput) {
    const rows = await this.prisma.employee.findMany({
      where,
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
      take: 8,
      select: {
        id: true,
        employeeCode: true,
        firstName: true,
        lastName: true,
        employmentStatus: true,
        email: true,
        department: { select: { name: true } },
        designation: { select: { name: true } },
      },
    });

    return rows.map((employee) => ({
      id: employee.id,
      code: employee.employeeCode,
      employee: this.employeeName(employee),
      department: employee.department?.name ?? '-',
      designation: employee.designation?.name ?? '-',
      status: employee.employmentStatus,
      profile: employee.email ? 'Complete enough' : 'Missing email',
      href: `/employees/${employee.id}`,
    }));
  }

  private employeeBaseWhere(
    currentUser: AuthenticatedUser,
    where: Prisma.EmployeeWhereInput = {},
  ): Prisma.EmployeeWhereInput {
    return {
      tenantId: currentUser.tenantId,
      isDeleted: false,
      deletedAt: null,
      ...where,
    };
  }

  private employeeScopedWhere(
    currentUser: AuthenticatedUser,
    where: Prisma.EmployeeWhereInput = {},
  ): Prisma.EmployeeWhereInput {
    const accessibleBusinessUnitIds =
      currentUser.accessContext?.accessibleBusinessUnitIds ?? [];
    const canUseBusinessUnitScope =
      !this.hasPrivilegedRole(currentUser) &&
      accessibleBusinessUnitIds.length > 0;

    return this.employeeBaseWhere(currentUser, {
      ...(canUseBusinessUnitScope
        ? { businessUnitId: { in: accessibleBusinessUnitIds } }
        : {}),
      ...where,
    });
  }

  /*
   * Headcount split by placement and status. Kept as one method so any view
   * that wants the distribution gets the same numbers, scoped by the caller's
   * own access rather than the tenant at large.
   */
  private async buildWorkforceDistributionSection(
    currentUser: AuthenticatedUser,
    order: number,
  ) {
    const employeeWhere = this.employeeScopedWhere(currentUser);

    const [statusGroups, departmentGroups, businessUnitGroups] =
      await Promise.all([
        this.prisma.employee.groupBy({
          by: ['employmentStatus'],
          where: employeeWhere,
          _count: { _all: true },
        }),
        this.prisma.employee.groupBy({
          by: ['departmentId'],
          where: employeeWhere,
          _count: { _all: true },
        }),
        this.prisma.employee.groupBy({
          by: ['businessUnitId'],
          where: employeeWhere,
          _count: { _all: true },
        }),
      ]);

    const [departments, businessUnits] = await Promise.all([
      this.prisma.department.findMany({
        where: {
          tenantId: currentUser.tenantId,
          id: {
            in: departmentGroups.flatMap((group) =>
              group.departmentId ? [group.departmentId] : [],
            ),
          },
        },
        select: { id: true, name: true },
      }),
      this.prisma.businessUnit.findMany({
        where: {
          tenantId: currentUser.tenantId,
          id: {
            in: businessUnitGroups.flatMap((group) =>
              group.businessUnitId ? [group.businessUnitId] : [],
            ),
          },
        },
        select: { id: true, name: true },
      }),
    ]);

    const departmentNames = new Map(
      departments.map((item) => [item.id, item.name]),
    );
    const businessUnitNames = new Map(
      businessUnits.map((item) => [item.id, item.name]),
    );

    return this.section(
      'distribution',
      'Workforce distribution',
      'grid',
      order,
      [
        this.chartWidget(
          'departmentDistribution',
          'Headcount by department',
          departmentGroups.map((group) => ({
            key: group.departmentId ?? 'unassigned',
            label: group.departmentId
              ? (departmentNames.get(group.departmentId) ??
                'Unknown department')
              : 'Unassigned',
            value: group._count._all,
          })),
        ),
        this.chartWidget(
          'businessUnitDistribution',
          'Headcount by business unit',
          businessUnitGroups.map((group) => ({
            key: group.businessUnitId ?? 'unassigned',
            label: group.businessUnitId
              ? (businessUnitNames.get(group.businessUnitId) ??
                'Unknown business unit')
              : 'Unassigned',
            value: group._count._all,
          })),
        ),
        this.chartWidget(
          'statusDistribution',
          'Employment status',
          statusGroups.map((group) => ({
            key: group.employmentStatus,
            label: group.employmentStatus,
            value: group._count._all,
          })),
        ),
      ],
    );
  }

  /*
   * Charts that answer the question a role actually has, built from the same
   * scoped employee set the rest of that view uses. Leave and attendance are
   * grouped rather than counted so the screen shows a shape, not a single
   * number with no context.
   */
  private async buildOperationsAnalyticsSection(
    currentUser: AuthenticatedUser,
    order: number,
    title = 'Operational analytics',
  ) {
    const employeeWhere = this.employeeScopedWhere(currentUser);
    const since = new Date();
    since.setMonth(since.getMonth() - 6);

    const [leaveByStatus, leaveByType, attendanceByStatus, leaveTypes] =
      await Promise.all([
        this.prisma.leaveRequest.groupBy({
          by: ['status'],
          where: { tenantId: currentUser.tenantId, employee: employeeWhere },
          _count: { _all: true },
        }),
        this.prisma.leaveRequest.groupBy({
          by: ['leaveTypeId'],
          where: {
            tenantId: currentUser.tenantId,
            employee: employeeWhere,
            createdAt: { gte: since },
          },
          _count: { _all: true },
        }),
        this.prisma.attendanceEntry.groupBy({
          by: ['status'],
          where: {
            tenantId: currentUser.tenantId,
            employee: employeeWhere,
            date: { gte: since },
          },
          _count: true,
        }),
        this.prisma.leaveType.findMany({
          where: { tenantId: currentUser.tenantId },
          select: { id: true, name: true },
        }),
      ]);

    const leaveTypeNames = new Map(
      leaveTypes.map((item) => [item.id, item.name]),
    );

    return this.section(
      title.toLowerCase().replace(/\s+/g, '-'),
      title,
      'grid',
      order,
      [
        this.chartWidget(
          'leaveByStatus',
          'Leave requests by status',
          leaveByStatus.map((group) => ({
            key: group.status,
            label: humanizeEnum(group.status),
            value: group._count._all,
          })),
        ),
        this.chartWidget(
          'leaveByType',
          'Leave taken by type (6 months)',
          leaveByType.map((group) => ({
            key: group.leaveTypeId,
            label: leaveTypeNames.get(group.leaveTypeId) ?? 'Unknown type',
            value: group._count._all,
          })),
        ),
        this.chartWidget(
          'attendanceByStatus',
          'Attendance mix (6 months)',
          attendanceByStatus.map((group) => ({
            key: group.status,
            label: humanizeEnum(group.status),
            value: group._count,
          })),
        ),
      ],
    );
  }

  private countEmployees(
    currentUser: AuthenticatedUser,
    where: Prisma.EmployeeWhereInput = {},
  ) {
    return this.prisma.employee.count({
      where: this.employeeScopedWhere(currentUser, where),
    });
  }

  private canViewAdminDashboard(currentUser: AuthenticatedUser) {
    return (
      this.hasPrivilegedRole(currentUser) ||
      this.hasAnyPermission(currentUser, [
        'settings.read',
        'tenant.settings.manage',
        'users.read',
        'roles.read',
      ])
    );
  }

  private canViewHrDashboard(currentUser: AuthenticatedUser) {
    return (
      this.hasPrivilegedRole(currentUser) ||
      currentUser.roleKeys.includes(ROLE_KEYS.HR) ||
      this.hasAnyPermission(currentUser, [
        'employees.read.all',
        'leave-requests.approve',
      ])
    );
  }

  private canAccessDashboardView(
    currentUser: AuthenticatedUser,
    view: DashboardView['key'],
    directReportsCount = 0,
  ) {
    switch (view) {
      case 'admin':
        return this.canViewAdminDashboard(currentUser);
      case 'hr':
        return this.canViewHrDashboard(currentUser);
      case 'manager':
        return this.canViewManagerDashboard(currentUser, directReportsCount);
      case 'employee':
        return this.canViewEmployeeDashboard(currentUser);
      case 'executive':
        return (
          this.hasPrivilegedRole(currentUser) ||
          currentUser.roleKeys.includes(ROLE_KEYS.CEO)
        );
    }
  }

  private canViewManagerDashboard(
    currentUser: AuthenticatedUser,
    directReportsCount: number,
  ) {
    return (
      this.hasPrivilegedRole(currentUser) ||
      currentUser.roleKeys.includes(ROLE_KEYS.MANAGER) ||
      directReportsCount > 0 ||
      this.hasAnyPermission(currentUser, [
        'leave-requests.approve',
        'timesheets.approve',
      ])
    );
  }

  private canViewEmployeeDashboard(currentUser: AuthenticatedUser) {
    return (
      this.hasPrivilegedRole(currentUser) ||
      currentUser.roleKeys.includes(ROLE_KEYS.EMPLOYEE) ||
      this.hasAnyPermission(currentUser, [
        'leave-requests.create',
        'timesheets.read',
        'attendance.read',
      ])
    );
  }

  private resolveDefaultView(
    currentUser: AuthenticatedUser,
    views: DashboardView[],
  ) {
    const preferred = this.hasPrivilegedRole(currentUser)
      ? 'admin'
      : currentUser.roleKeys.includes(ROLE_KEYS.HR)
        ? 'hr'
        : currentUser.roleKeys.includes(ROLE_KEYS.MANAGER)
          ? 'manager'
          : 'employee';

    return (
      views.find((view) => view.key === preferred)?.key ??
      views[0]?.key ??
      'employee'
    );
  }

  private hasAnyPermission(
    currentUser: AuthenticatedUser,
    permissions: string[],
  ) {
    return permissions.some((permission) =>
      currentUser.permissionKeys.includes(permission),
    );
  }

  private hasPrivilegedRole(currentUser: AuthenticatedUser) {
    return currentUser.roleKeys.some((roleKey) =>
      PRIVILEGED_ROLES.has(roleKey),
    );
  }

  private actions(
    currentUser: AuthenticatedUser,
    actions: Array<DashboardAction & { permissionKey?: string }>,
  ): DashboardAction[] {
    return actions
      .filter((action) => DASHBOARD_ROUTES.has(action.href))
      .filter((action) =>
        action.permissionKey
          ? this.hasPrivilegedRole(currentUser) ||
            currentUser.permissionKeys.includes(action.permissionKey)
          : true,
      )
      .map((action) => ({
        key: action.key,
        label: action.label,
        href: action.href,
        description: action.description,
        icon: action.icon,
        variant: action.variant,
        badgeCount: action.badgeCount,
      }));
  }

  private action(
    key: string,
    label: string,
    href: string,
    permissionKey?: string,
  ): DashboardAction & { permissionKey?: string } {
    return { key, label, href, permissionKey };
  }

  private section(
    key: string,
    title: string,
    layout: DashboardSection['layout'],
    order: number,
    widgets: DashboardWidget[],
    description?: string,
  ): DashboardSection {
    return { key, title, description, layout, order, widgets };
  }

  private metric(
    key: string,
    title: string,
    value: number | string,
    subtitle: string,
    href?: string,
    severity: DashboardSeverity = 'neutral',
  ): DashboardWidget {
    return {
      key,
      title,
      type: 'metric-card',
      order: 10,
      value,
      subtitle,
      severity,
      action: href ? { key: `${key}Action`, label: 'Open', href } : undefined,
    };
  }

  private summaryWidget(
    key: string,
    title: string,
    type: DashboardWidgetType,
    data: unknown,
    href?: string,
  ): DashboardWidget {
    return {
      key,
      title,
      type,
      order: 10,
      data,
      action: href
        ? { key: `${key}Action`, label: 'View all', href }
        : undefined,
      emptyState: 'No records found for this widget.',
    };
  }

  private chartWidget(
    key: string,
    title: string,
    rows: unknown[],
  ): DashboardWidget {
    return {
      key,
      title,
      type: 'chart',
      order: 10,
      data: { rows },
      emptyState: 'No aggregate data is available.',
    };
  }

  private tableWidget(
    key: string,
    title: string,
    rows: unknown[],
    href?: string,
  ): DashboardWidget {
    return {
      key,
      title,
      type: 'table',
      order: 10,
      data: { rows },
      action: href
        ? { key: `${key}Action`, label: 'View all', href }
        : undefined,
      emptyState: 'No rows to show.',
    };
  }

  private exceptionWidget(
    key: string,
    title: string,
    rows: unknown[],
    href?: string,
  ): DashboardWidget {
    return {
      key,
      title,
      type: 'exception-list',
      order: 10,
      data: { rows },
      severity: rows.length ? 'warning' : 'good',
      action: href ? { key: `${key}Action`, label: 'Review', href } : undefined,
      emptyState: 'No active exceptions.',
    };
  }

  private insightWidget(
    key: string,
    title: string,
    items: unknown[],
  ): DashboardWidget {
    return {
      key,
      title,
      type: 'insight-list',
      order: 10,
      data: { items },
      emptyState: 'No insights need attention.',
    };
  }

  private kpiWidget(
    key: string,
    title: string,
    data: { complete: number; total: number; items: unknown[] },
  ): DashboardWidget {
    return {
      key,
      title,
      type: 'compliance-status',
      order: 10,
      value: `${data.complete}/${data.total}`,
      severity: data.complete === data.total ? 'good' : 'warning',
      data,
    };
  }

  private profileWidget(
    employee: CurrentEmployee | null,
    profileGaps: string[],
  ): DashboardWidget {
    return {
      key: 'profileSummary',
      title: 'Profile summary',
      type: 'profile-summary',
      order: 10,
      severity: profileGaps.length ? 'warning' : 'good',
      data: employee
        ? {
            employeeCode: employee.employeeCode,
            name: this.employeeName(employee),
            manager: employee.manager
              ? this.employeeName(employee.manager)
              : null,
            department: employee.department?.name ?? null,
            designation: employee.designation?.name ?? null,
            status: employee.employmentStatus,
            joiningDate: employee.hireDate.toISOString().slice(0, 10),
            gaps: profileGaps,
          }
        : { gaps: profileGaps },
      action: {
        key: 'profile',
        label: 'Open profile',
        href: '/my-profile',
      },
    };
  }

  private quickActionsWidget(
    key: string,
    actions: DashboardAction[],
  ): DashboardWidget {
    return {
      key,
      title: 'Quick actions',
      type: 'quick-actions',
      order: 10,
      actions,
      emptyState: 'No actions are available for your access level.',
    };
  }

  private row(
    key: string,
    label: string,
    value: number | string,
    href?: string,
    status: DashboardSeverity = 'neutral',
  ) {
    return { key, label, value, href, status };
  }

  private setupItem(
    key: string,
    label: string,
    configured: boolean,
    href: string,
  ) {
    return {
      key,
      label,
      value: configured ? 'Configured' : 'Needs setup',
      href,
      status: configured ? 'good' : 'warning',
    };
  }

  private getProfileGaps(employee: CurrentEmployee) {
    return [
      employee.email ? null : 'work email',
      employee.managerEmployeeId ? null : 'manager',
      employee.departmentId ? null : 'department',
      employee.designationId ? null : 'designation',
      employee.employeeLevelId ? null : 'employee level',
      employee.ownerUserId ? null : 'owner',
    ].filter((gap): gap is string => Boolean(gap));
  }

  private employeeName(employee: {
    employeeCode?: string | null;
    firstName: string;
    lastName: string;
  }) {
    const name = `${employee.firstName} ${employee.lastName}`.trim();
    return employee.employeeCode ? `${name} (${employee.employeeCode})` : name;
  }

  private getStartOfMonth() {
    const now = new Date();
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  }

  private getTodayRange() {
    const now = new Date();
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setDate(start.getDate() + 1);
    return { start, end };
  }
}

/* PENDING_APPROVAL -> Pending approval, so charts read like prose. */
function humanizeEnum(value: string) {
  const text = String(value).replace(/[_-]+/g, ' ').toLowerCase().trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : 'Unknown';
}
