import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import { AppModule } from '../src/app.module';
import type { AuthenticatedUser } from '../src/common/interfaces/authenticated-request.interface';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { ApprovalsService } from '../src/modules/approvals/approvals.service';
import { ApprovalMatrixResolverService } from '../src/modules/approvals/approval-matrix-resolver.service';
import { ClaimsService } from '../src/modules/claims/claims.service';
import { StorageService } from '../src/common/storage/storage.service';
import { AttendanceService } from '../src/modules/attendance/attendance.service';
import { EmployeeAccessService } from '../src/modules/employees/employee-access.service';
import { EmployeeProfilesService } from '../src/modules/employees/employee-profiles.service';
import { LeaveService } from '../src/modules/leave/leave.service';
import { OnboardingService } from '../src/modules/onboarding/onboarding.service';
import {
  TimesheetPolicyResolverService,
  type ResolvedTimesheetPolicy,
} from '../src/modules/timesheets/timesheet-policy-resolver.service';
import { TimesheetWorkflowService } from '../src/modules/timesheets/timesheet-workflow.service';
import { LoansService } from '../src/modules/loans/loans.service';
import { RecruitmentService } from '../src/modules/recruitment/recruitment.service';
import { EmailService } from '../src/modules/notifications/email/email.service';
import { OutboxDispatcherService } from '../src/modules/outbox/outbox-dispatcher.service';
import { WorkflowDispatchService } from '../src/modules/workflows/workflow-dispatch.service';
import { WorkflowRuntimeService } from '../src/modules/workflows/workflow-runtime.service';
import { DbFixtures, describeWithDatabase } from './helpers/db-fixtures';

/**
 * DP-MASTER WP-03.S6 (residual producers).
 *
 * EVIDENCE CLASS: database-backed integration. The real LoansService and
 * ClaimsService run against real PostgreSQL, the real approvals engine and the
 * real transactional outbox. Only two things are substituted, both on purpose:
 * the approval-route resolver (which needs a configured approval matrix, not
 * the subject here) and the injected faults.
 *
 * Owner decision under test: with WORKFLOW_EXECUTION_MODE=durable the workflow
 * event is written in the producer's own transaction. A failure to enqueue
 * ROLLS THE BUSINESS CHANGE BACK (domain row, approval state and audit all
 * unchanged); a failure in delivery after commit never does.
 */
describeWithDatabase()(
  'Workflow producers: atomic durable enqueue (e2e, DB)',
  () => {
    jest.setTimeout(600_000);

    let moduleRef: TestingModule;
    let app: INestApplication;
    let prisma: PrismaService;
    let loans: LoansService;
    let claims: ClaimsService;
    let attendance: AttendanceService;
    let onboarding: OnboardingService;
    let profiles: EmployeeProfilesService;
    let timesheetWorkflow: TimesheetWorkflowService;
    let attendanceActor: AuthenticatedUser;
    let attendanceAdmin: AuthenticatedUser;
    let timesheetAdmin: AuthenticatedUser;
    let documentTypeId: string;
    let onboardingTemplateId: string;
    let correctionDayCounter = 0;
    let attendanceDayCounter = 0;
    let leave: LeaveService;
    let recruitment: RecruitmentService;
    let leaveTypeId: string;
    let employeeActor: AuthenticatedUser;
    let leaveDayCounter = 0;
    let approvals: ApprovalsService;
    let resolver: ApprovalMatrixResolverService;
    let dispatch: WorkflowDispatchService;
    let outboxDispatcher: OutboxDispatcherService;
    let fixtures: DbFixtures;
    const suffix = randomUUID().slice(0, 6);
    const identityIds: string[] = [];

    let tenantId: string;
    let otherTenantId: string;
    let businessUnitId: string;
    let employeeId: string;
    let employeeUserId: string;
    let approverUserId: string;
    let approver: AuthenticatedUser;
    let otherTenantApprover: AuthenticatedUser;
    let claimTypeId: string;

    const asUser = (userId: string, tenant: string): AuthenticatedUser => ({
      userId,
      tenantId: tenant,
      email: `${userId}@example.test`,
      roleIds: [],
      roleKeys: ['admin'],
      permissionKeys: [],
    });

    const makeUser = async (tenant: string, bu: string, label: string) => {
      const email = `wp3b-${label}-${suffix}@example.test`;
      const identity = await prisma.identity.upsert({
        where: { email },
        update: {},
        create: { email, passwordHash: 'not-used-in-this-test' },
        select: { id: true },
      });
      identityIds.push(identity.id);
      const user = await prisma.user.create({
        data: {
          tenantId: tenant,
          businessUnitId: bu,
          firstName: 'Wp3b',
          lastName: label,
          email,
          passwordHash: 'not-used-in-this-test',
          identityId: identity.id,
        },
        select: { id: true },
      });
      return user.id;
    };

    const outboxFor = (aggregateId: string) =>
      prisma.outboxEvent.findMany({
        where: { tenantId, aggregateId, eventType: 'WORKFLOW_EVENT_RECEIVED' },
      });

    /** A SUBMITTED loan with a live one-step approval assigned to `approver`. */
    const submittedLoan = async () => {
      const loan = await prisma.loanRequest.create({
        data: {
          tenantId,
          employeeId,
          requestNumber: `LN-${randomUUID().slice(0, 10)}`,
          status: 'SUBMITTED',
          requestedAmount: new Prisma.Decimal(1200),
          outstandingBalance: new Prisma.Decimal(1200),
          currencyCode: 'PKR',
          installmentCount: 3,
          requestedStartDate: new Date('2027-01-01'),
          createdByUserId: employeeUserId,
        },
      });
      await prisma.$transaction((tx) =>
        approvals.createWorkflow(
          {
            user: asUser(employeeUserId, tenantId),
            moduleKey: 'loan',
            entityType: 'loanRequest',
            entityId: loan.id,
            title: `Loan ${loan.requestNumber}`,
            submittedForEmployeeId: employeeId,
            steps: [
              {
                sequence: 1,
                approvalMode: 'ANY_ONE',
                candidateUserIds: [approverUserId],
              },
            ],
          },
          tx,
        ),
      );
      return loan.id;
    };

    const draftLoan = async () => {
      const loan = await prisma.loanRequest.create({
        data: {
          tenantId,
          employeeId,
          requestNumber: `LN-${randomUUID().slice(0, 10)}`,
          status: 'DRAFT',
          requestedAmount: new Prisma.Decimal(1200),
          outstandingBalance: new Prisma.Decimal(1200),
          currencyCode: 'PKR',
          installmentCount: 3,
          requestedStartDate: new Date('2027-01-01'),
          createdByUserId: employeeUserId,
        },
      });
      return loan.id;
    };

    const activeLoan = async () => {
      const loan = await prisma.loanRequest.create({
        data: {
          tenantId,
          employeeId,
          requestNumber: `LN-${randomUUID().slice(0, 10)}`,
          status: 'ACTIVE',
          requestedAmount: new Prisma.Decimal(1200),
          approvedAmount: new Prisma.Decimal(1200),
          outstandingBalance: new Prisma.Decimal(1200),
          currencyCode: 'PKR',
          installmentCount: 3,
          requestedStartDate: new Date('2027-01-01'),
          createdByUserId: employeeUserId,
        },
      });
      return loan.id;
    };

    const claimWithLine = async (status: 'DRAFT' | 'SUBMITTED') => {
      const claim = await prisma.claimRequest.create({
        data: {
          tenantId,
          employeeId,
          status,
          title: `Claim ${suffix}`,
          submittedAmount: new Prisma.Decimal(100),
          approvedAmount: new Prisma.Decimal(100),
          currencyCode: 'PKR',
        },
      });
      await prisma.claimLineItem.create({
        data: {
          tenantId,
          claimRequestId: claim.id,
          employeeId,
          claimTypeId,
          transactionDate: new Date('2026-12-01'),
          amount: new Prisma.Decimal(100),
          approvedAmount: new Prisma.Decimal(100),
          currencyCode: 'PKR',
        },
      });
      return claim.id;
    };

    const claimApproval = async (claimId: string, steps = 1) => {
      await prisma.$transaction((tx) =>
        approvals.createWorkflow(
          {
            user: asUser(employeeUserId, tenantId),
            moduleKey: 'claim',
            entityType: 'claimRequest',
            entityId: claimId,
            title: `Claim ${claimId}`,
            submittedForEmployeeId: employeeId,
            steps: Array.from({ length: steps }, (_, i) => ({
              sequence: i + 1,
              approvalMode: 'ANY_ONE' as const,
              candidateUserIds: [approverUserId],
            })),
          },
          tx,
        ),
      );
    };

    const approvalStatus = async (moduleKey: string, entityId: string) =>
      (
        await prisma.approvalRequest.findFirstOrThrow({
          where: { tenantId, moduleKey, entityId },
          select: { status: true },
        })
      ).status;

    interface Case {
      name: string;
      /** Prepare a record; returns its id. */
      prepare: () => Promise<string>;
      run: (id: string, user?: AuthenticatedUser) => Promise<unknown>;
      status: (id: string) => Promise<string>;
      /** The record the event is about, when it only exists after the run. */
      entityId?: (id: string) => Promise<string | null>;
      /** The transition id the producer must have used, from committed state. */
      transition?: (entityId: string) => Promise<string>;
      /** The approval request state the producer must also leave untouched. */
      approval?: (id: string) => Promise<string>;
      before: string;
      after: string;
      eventKey: string;
      auditAction?: string;
    }

    const loanStatus = async (id: string) =>
      (
        await prisma.loanRequest.findFirstOrThrow({
          where: { id, tenantId },
          select: { status: true },
        })
      ).status;
    const claimStatus = async (id: string) =>
      (
        await prisma.claimRequest.findFirstOrThrow({
          where: { id, tenantId },
          select: { status: true },
        })
      ).status;

    const updatedAtOf = async (
      model: 'loanRequest' | 'claimRequest',
      id: string,
    ) => {
      const row =
        model === 'loanRequest'
          ? await prisma.loanRequest.findFirstOrThrow({
              where: { id, tenantId },
              select: { updatedAt: true },
            })
          : await prisma.claimRequest.findFirstOrThrow({
              where: { id, tenantId },
              select: { updatedAt: true },
            });
      return row.updatedAt.getTime();
    };

    const pendingLeave = async () => {
      const request = await prisma.leaveRequest.create({
        data: {
          tenantId,
          employeeId,
          leaveTypeId,
          startDate: new Date('2032-03-04'),
          endDate: new Date('2032-03-04'),
          totalDays: 1,
          reason: `decision-${randomUUID()}`,
          status: 'PENDING',
        },
        select: { id: true },
      });
      await prisma.leaveApprovalStep.create({
        data: {
          tenantId,
          leaveRequestId: request.id,
          stepOrder: 1,
          approverType: 'USER',
          approverUserId,
          approvalMode: 'ANY_ONE',
        },
      });
      return request.id;
    };
    const leaveStatus = async (id: string) =>
      (
        await prisma.leaveRequest.findFirstOrThrow({
          where: { id, tenantId },
          select: { status: true },
        })
      ).status;
    const leaveStepStatus = async (id: string) =>
      (
        await prisma.leaveApprovalStep.findFirstOrThrow({
          where: { leaveRequestId: id, tenantId },
          select: { status: true },
        })
      ).status;
    /** A submit case's "id" is its reason marker; the request exists only after. */
    const submitLeave = (marker: string, user: AuthenticatedUser) => {
      leaveDayCounter += 1;
      const day = new Date(Date.UTC(2031, 0, 1 + leaveDayCounter * 2));
      const iso = day.toISOString().slice(0, 10);
      return leave.submitLeaveRequest(user, {
        leaveTypeId,
        startDate: iso,
        endDate: iso,
        reason: marker,
      } as never);
    };
    const leaveByMarker = (marker: string) =>
      prisma.leaveRequest.findFirst({
        where: { tenantId, reason: marker },
        select: { id: true, status: true },
      });

    const pendingApplication = async () => {
      const unique = randomUUID().slice(0, 8);
      const candidate = await prisma.candidate.create({
        data: {
          tenantId,
          firstName: 'Cand',
          lastName: unique,
          email: `cand-${unique}@example.test`,
          phone: '+97400000001',
        },
        select: { id: true },
      });
      const opening = await prisma.jobOpening.create({
        data: { tenantId, title: `Opening ${unique}`, status: 'OPEN' },
        select: { id: true },
      });
      const application = await prisma.application.create({
        data: {
          tenantId,
          candidateId: candidate.id,
          jobOpeningId: opening.id,
          stage: 'APPLIED',
        },
        select: { id: true },
      });
      return application.id;
    };

    // ---- attendance corrections --------------------------------------
    const pendingCorrection = async () => {
      const count = await prisma.attendanceCorrectionRequest.count({
        where: { tenantId },
      });
      // One entry per day: approving creates it, so each request needs its own.
      correctionDayCounter += 1;
      const day = new Date(Date.UTC(2032, 0, 1 + correctionDayCounter));
      const request = await prisma.attendanceCorrectionRequest.create({
        data: {
          tenantId,
          employeeId,
          requestedByUserId: employeeUserId,
          requestNumber: `ACR-WP3B-${count}-${randomUUID().slice(0, 6)}`,
          correctionType: 'MISSED_CHECK_IN',
          requestedCheckInAtUtc: new Date(day.getTime() + 9 * 3_600_000),
          attendanceDate: day,
          reason: `seeded-${randomUUID()}`,
          status: 'PENDING_APPROVAL',
          submittedAtUtc: new Date(),
        },
        select: { id: true },
      });
      return request.id;
    };
    const correctionStatus = async (id: string) =>
      (
        await prisma.attendanceCorrectionRequest.findFirstOrThrow({
          where: { id, tenantId },
          select: { status: true },
        })
      ).status;
    const correctionByReason = (marker: string) =>
      prisma.attendanceCorrectionRequest.findFirst({
        where: { tenantId, reason: marker },
        select: { id: true, status: true },
      });

    // ---- onboarding -------------------------------------------------------
    const approvedCandidate = async () => {
      const unique = randomUUID().slice(0, 8);
      const candidate = await prisma.candidate.create({
        data: {
          tenantId,
          firstName: 'Onb',
          lastName: unique,
          email: `onb-${unique}@example.test`,
          phone: '+97400000003',
          currentStatus: 'APPROVED',
        },
        select: { id: true },
      });
      return candidate.id;
    };
    const onboardingTasksFor = (candidateId: string) =>
      prisma.onboardingTask.findMany({
        where: {
          tenantId,
          assignedUserId: { not: null },
          employeeOnboarding: { candidateId },
        },
        orderBy: { sortOrder: 'asc' },
        select: { id: true, updatedAt: true },
      });
    const unassignedTask = async () => {
      const record = await prisma.employeeOnboarding.create({
        data: {
          tenantId,
          title: `Onb ${randomUUID().slice(0, 6)}`,
          status: 'NOT_STARTED',
          ownerUserId: approverUserId,
        },
        select: { id: true },
      });
      const task = await prisma.onboardingTask.create({
        data: {
          tenantId,
          employeeOnboardingId: record.id,
          title: 'Collect documents',
        },
        select: { id: true },
      });
      return `${record.id}|${task.id}`;
    };
    const taskOf = (compound: string) => compound.split('|')[1];

    // ---- timesheets -------------------------------------------------------
    const makeTimesheet = async (
      status: 'PENDING_APPROVAL' | 'IN_PROGRESS',
      weekStatus: 'SUBMITTED' | 'PENDING_APPROVAL' | 'READY_TO_SUBMIT',
    ) => {
      const timesheet = await prisma.timesheet.create({
        data: {
          tenantId,
          employeeId,
          year: 2031 + Math.floor(Math.random() * 3000),
          month: 1 + Math.floor(Math.random() * 12),
          periodStart: new Date('2031-01-01T00:00:00.000Z'),
          periodEnd: new Date('2031-01-31T00:00:00.000Z'),
          status,
        },
        select: { id: true },
      });
      const week = await prisma.timesheetWeek.create({
        data: {
          tenantId,
          timesheetId: timesheet.id,
          weekNumber: 1,
          startDate: new Date('2031-01-01T00:00:00.000Z'),
          endDate: new Date('2031-01-07T00:00:00.000Z'),
          status: weekStatus,
        },
        select: { id: true },
      });
      return { timesheetId: timesheet.id, weekId: week.id };
    };
    const timesheetState = async (id: string) =>
      (
        await prisma.timesheet.findFirstOrThrow({
          where: { id, tenantId },
          select: { status: true },
        })
      ).status;
    const weekState = async (compound: string) =>
      (
        await prisma.timesheetWeek.findFirstOrThrow({
          where: { id: compound.split('|')[1], tenantId },
          select: { status: true },
        })
      ).status;

    const cases = (): Case[] => [
      {
        name: 'attendance correction submit',
        prepare: async () => `corr-${randomUUID()}`,
        run: (marker, user = attendanceActor) => {
          attendanceDayCounter += 1;
          const day = new Date(Date.UTC(2031, 6, 1 + attendanceDayCounter));
          return attendance.createCorrectionRequest(user, {
            correctionType: 'MISSED_CHECK_IN',
            requestedCheckInAtUtc: new Date(
              day.getTime() + 9 * 3_600_000,
            ).toISOString(),
            attendanceDate: day.toISOString().slice(0, 10),
            reason: marker,
          } as never);
        },
        status: async (marker) =>
          (await correctionByReason(marker))?.status ?? 'NONE',
        entityId: async (marker) =>
          (await correctionByReason(marker))?.id ?? null,
        before: 'NONE',
        after: 'PENDING_APPROVAL',
        eventKey: 'attendance.correction.submitted.approver',
        transition: async (entity) => `submitted:${entity}`,
      },
      {
        name: 'attendance correction cancel',
        prepare: pendingCorrection,
        run: (id, user = attendanceActor) =>
          attendance.cancelCorrectionRequest(user, id, {} as never),
        status: correctionStatus,
        before: 'PENDING_APPROVAL',
        after: 'CANCELLED',
        eventKey: 'attendance.correction.cancelled.approver',
        transition: async (id) => `cancelled:${id}`,
      },
      {
        name: 'attendance correction approve',
        prepare: pendingCorrection,
        run: (id, user = attendanceAdmin) =>
          attendance.approveCorrectionRequest(user, id, {} as never),
        status: correctionStatus,
        before: 'PENDING_APPROVAL',
        after: 'APPROVED',
        eventKey: 'attendance.correction.approved.employee',
        transition: async (id) => `approve:${id}`,
      },
      {
        name: 'attendance correction reject',
        prepare: pendingCorrection,
        run: (id, user = attendanceAdmin) =>
          attendance.rejectCorrectionRequest(user, id, {} as never),
        status: correctionStatus,
        before: 'PENDING_APPROVAL',
        after: 'REJECTED',
        eventKey: 'attendance.correction.rejected.employee',
        transition: async (id) => `reject:${id}`,
      },
      {
        name: 'onboarding created with assigned tasks',
        prepare: approvedCandidate,
        run: (candidateId, user = approver) =>
          onboarding.createFromCandidate(user, {
            candidateId,
            templateId: onboardingTemplateId,
            createEmployee: false,
          } as never),
        status: async (candidateId) =>
          (
            await prisma.employeeOnboarding.findFirst({
              where: { tenantId, candidateId },
              select: { status: true },
            })
          )?.status ?? 'NONE',
        entityId: async (candidateId) =>
          (await onboardingTasksFor(candidateId))[0]?.id ?? null,
        before: 'NONE',
        after: 'NOT_STARTED',
        eventKey: 'employee.onboarding.task.assigned',
      },
      {
        name: 'onboarding task assigned',
        prepare: unassignedTask,
        run: (compound, user = approver) =>
          onboarding.updateTask(
            user,
            compound.split('|')[0],
            taskOf(compound),
            { assignedUserId: approverUserId } as never,
          ),
        status: async (compound) =>
          (
            await prisma.onboardingTask.findFirstOrThrow({
              where: { id: taskOf(compound), tenantId },
              select: { assignedUserId: true },
            })
          ).assignedUserId
            ? 'ASSIGNED'
            : 'UNASSIGNED',
        entityId: async (compound) => taskOf(compound),
        before: 'UNASSIGNED',
        after: 'ASSIGNED',
        eventKey: 'employee.onboarding.task.assigned',
        transition: async (taskId) => {
          const task = await prisma.onboardingTask.findFirstOrThrow({
            where: { id: taskId, tenantId },
            select: { updatedAt: true },
          });
          return `assigned:${taskId}:${task.updatedAt.getTime()}`;
        },
      },
      {
        name: 'employee document uploaded',
        prepare: async () => `doc-${randomUUID()}`,
        run: (title, user = approver) =>
          profiles.uploadEmployeeDocument(
            user,
            employeeId,
            {
              buffer: Buffer.from('%PDF-1.4 wp3b'),
              originalname: `${title}.pdf`,
              mimetype: 'application/pdf',
              size: 13,
            } as never,
            { documentTypeId, title } as never,
          ),
        status: async (title) =>
          (await prisma.document.count({ where: { tenantId, title } })) > 0
            ? 'UPLOADED'
            : 'NONE',
        entityId: async (title) =>
          (
            await prisma.document.findFirst({
              where: { tenantId, title },
              select: { id: true },
            })
          )?.id ?? null,
        before: 'NONE',
        after: 'UPLOADED',
        eventKey: 'employee.document.uploaded.hr',
        transition: async (documentId) => `uploaded:${documentId}`,
      },
      {
        name: 'timesheet returned for correction',
        prepare: async () =>
          (await makeTimesheet('PENDING_APPROVAL', 'SUBMITTED')).timesheetId,
        run: (id, user = timesheetAdmin) =>
          timesheetWorkflow.requestCorrection(user, id, {
            reason: 'Please correct',
          } as never),
        status: timesheetState,
        before: 'PENDING_APPROVAL',
        after: 'DRAFT',
        eventKey: 'TIMESHEET_REJECTED',
        transition: async (id) => {
          const row = await prisma.timesheet.findFirstOrThrow({
            where: { id, tenantId },
            select: { version: true },
          });
          // The return bumps the version from its initial 1; the recalculation that
          // follows commit bumps it again, so the id is the version AT the return.
          void row;
          return 'correction-requested:2';
        },
      },
      {
        name: 'timesheet week submitted',
        prepare: async () => {
          const { timesheetId, weekId } = await makeTimesheet(
            'IN_PROGRESS',
            'READY_TO_SUBMIT',
          );
          return `${timesheetId}|${weekId}`;
        },
        run: (compound, user = employeeActor) =>
          timesheetWorkflow.submitWeek(
            user,
            compound.split('|')[0],
            compound.split('|')[1],
            { weekVersion: 1 } as never,
          ),
        status: weekState,
        entityId: async (compound) => `${compound.split('|')[1]}:v1`,
        before: 'READY_TO_SUBMIT',
        after: 'PENDING_APPROVAL',
        eventKey: 'TIMESHEET_APPROVAL_REQUEST',
        transition: async (entity) =>
          `submitted:${
            (
              await prisma.approvalRequest.findFirstOrThrow({
                where: { tenantId, moduleKey: 'timesheet', entityId: entity },
                select: { id: true },
              })
            ).id
          }`,
      },
      {
        name: 'timesheet reopening approved',
        prepare: async () => {
          const { timesheetId, weekId } = await makeTimesheet(
            'PENDING_APPROVAL',
            'PENDING_APPROVAL',
          );
          await prisma.timesheetWeek.update({
            where: { id: weekId },
            data: { status: 'REOPENING_REQUESTED' },
          });
          const approvalId = await prisma.$transaction(async (tx) => {
            const created = await approvals.createWorkflow(
              {
                user: asUser(employeeUserId, tenantId),
                moduleKey: 'timesheet',
                entityType: 'timesheetReopening',
                entityId: `${weekId}:reopen:${randomUUID()}`,
                title: 'Reopen week',
                submittedForEmployeeId: employeeId,
                steps: [
                  {
                    sequence: 1,
                    approvalMode: 'ANY_ONE',
                    candidateUserIds: [approverUserId],
                  },
                ],
              },
              tx,
            );
            return created.id;
          });
          const request = await prisma.timesheetReopeningRequest.create({
            data: {
              tenantId,
              timesheetId,
              weekId,
              requestedById: employeeUserId,
              reason: 'Need to amend hours',
              previousWeekStatus: 'APPROVED',
              approvalRequestId: approvalId,
            },
            select: { id: true },
          });
          return `${timesheetId}|${weekId}|${request.id}`;
        },
        run: (
          compound,
          user = { ...approver, permissionKeys: ['timesheets.approve'] },
        ) => {
          const [timesheetId, weekId, requestId] = compound.split('|');
          return timesheetWorkflow.decideReopening(
            user,
            timesheetId,
            weekId,
            requestId,
            { approve: true } as never,
          );
        },
        status: async (compound) =>
          (
            await prisma.timesheetReopeningRequest.findFirstOrThrow({
              where: { id: compound.split('|')[2], tenantId },
              select: { status: true },
            })
          ).status,
        entityId: async (compound) => compound.split('|')[1],
        before: 'PENDING',
        after: 'APPROVED',
        eventKey: 'TIMESHEET_REOPENED',
        transition: async (weekId) =>
          `reopened:${
            (
              await prisma.timesheetReopeningRequest.findFirstOrThrow({
                where: { weekId, tenantId },
                select: { id: true },
              })
            ).id
          }`,
      },
      {
        name: 'timesheet exported to payroll',
        prepare: async () => {
          const { timesheetId, weekId } = await makeTimesheet(
            'PENDING_APPROVAL',
            'PENDING_APPROVAL',
          );
          await prisma.timesheetWeek.update({
            where: { id: weekId },
            data: { status: 'APPROVED', requiredHours: 40 },
          });
          await prisma.timesheet.update({
            where: { id: timesheetId },
            data: { payrollStatus: 'READY' },
          });
          return timesheetId;
        },
        run: (id, user = approver) => {
          // Payroll integration is a tenant policy choice; this suite is not
          // about the policy, so the resolved values enable it.
          const resolverService = app.get<TimesheetPolicyResolverService>(
            TimesheetPolicyResolverService,
          );
          const original: (
            ...args: Parameters<
              TimesheetPolicyResolverService['resolveForEmployee']
            >
          ) => Promise<ResolvedTimesheetPolicy> =
            resolverService.resolveForEmployee.bind(resolverService) as never;
          jest
            .spyOn(resolverService, 'resolveForEmployee')
            .mockImplementation(async (...args) => {
              const resolved = await original(...args);
              return {
                ...resolved,
                values: { ...resolved.values, payrollUsage: 'EXPORT' },
              };
            });
          return timesheetWorkflow.handoffToPayroll(user, id);
        },
        status: async (id) =>
          (
            await prisma.timesheet.findFirstOrThrow({
              where: { id, tenantId },
              select: { payrollStatus: true },
            })
          ).payrollStatus,
        entityId: async (id) =>
          (
            await prisma.timesheetPayrollHandoff.findFirst({
              where: { timesheetId: id, tenantId },
              select: { id: true },
            })
          )?.id ?? null,
        before: 'READY',
        after: 'EXPORTED',
        eventKey: 'TIMESHEET_PAYROLL_EXPORTED',
        transition: async (handoffId) => `exported:${handoffId}`,
      },
      {
        name: 'timesheet week rejected',
        prepare: async () => {
          const { timesheetId, weekId } = await makeTimesheet(
            'PENDING_APPROVAL',
            'PENDING_APPROVAL',
          );
          const approvalId = await prisma.$transaction(async (tx) => {
            const created = await approvals.createWorkflow(
              {
                user: asUser(employeeUserId, tenantId),
                moduleKey: 'timesheet',
                entityType: 'timesheetWeek',
                entityId: `${weekId}:v1`,
                title: 'Week',
                submittedForEmployeeId: employeeId,
                steps: [
                  {
                    sequence: 1,
                    approvalMode: 'ANY_ONE',
                    candidateUserIds: [approverUserId],
                  },
                ],
              },
              tx,
            );
            return created.id;
          });
          await prisma.timesheetWeek.update({
            where: { id: weekId },
            data: { approvalRequestId: approvalId },
          });
          return `${timesheetId}|${weekId}`;
        },
        run: (compound, user = approver) =>
          timesheetWorkflow.decideWeek(
            user,
            compound.split('|')[0],
            compound.split('|')[1],
            'REJECTED',
            { reason: 'Hours do not add up' } as never,
          ),
        status: weekState,
        entityId: async (compound) => compound.split('|')[1],
        approval: async (compound) =>
          (
            await prisma.approvalRequest.findFirstOrThrow({
              where: { tenantId, entityId: `${compound.split('|')[1]}:v1` },
              select: { status: true },
            })
          ).status,
        before: 'PENDING_APPROVAL',
        after: 'REJECTED',
        eventKey: 'TIMESHEET_REJECTED',
        transition: async (weekId) =>
          `rejected:${
            (
              await prisma.timesheetWeek.findFirstOrThrow({
                where: { id: weekId, tenantId },
                select: { approvalRequestId: true },
              })
            ).approvalRequestId
          }`,
      },
      {
        name: 'leave submit',
        prepare: async () => `submit-${randomUUID()}`,
        run: (marker, user = employeeActor) => submitLeave(marker, user),
        status: async (marker) =>
          (await leaveByMarker(marker))?.status ?? 'NONE',
        entityId: async (marker) => (await leaveByMarker(marker))?.id ?? null,
        before: 'NONE',
        after: 'PENDING',
        eventKey: 'leave.request.submitted.approver',
      },
      {
        name: 'leave approve',
        prepare: pendingLeave,
        run: (id, user = approver) =>
          leave.approveLeaveRequest(user, id, {} as never),
        status: leaveStatus,
        approval: leaveStepStatus,
        before: 'PENDING',
        after: 'APPROVED',
        eventKey: 'leave.request.approved.employee',
        auditAction: 'LEAVE_REQUEST_APPROVED',
      },
      {
        name: 'leave reject',
        prepare: pendingLeave,
        run: (id, user = approver) =>
          leave.rejectLeaveRequest(user, id, {} as never),
        status: leaveStatus,
        approval: leaveStepStatus,
        before: 'PENDING',
        after: 'REJECTED',
        eventKey: 'leave.request.rejected.employee',
        auditAction: 'LEAVE_REQUEST_REJECTED',
      },
      {
        name: 'recruitment stage move',
        prepare: pendingApplication,
        run: (id, user = approver) =>
          recruitment.moveApplicationStage(user, id, {
            stage: 'SCREENING',
          } as never),
        status: async (id) =>
          (
            await prisma.application.findFirstOrThrow({
              where: { id, tenantId },
              select: { stage: true },
            })
          ).stage,
        approval: async (id) =>
          String(
            await prisma.applicationStageHistory.count({
              where: { applicationId: id, tenantId },
            }),
          ),
        before: 'APPLIED',
        after: 'SCREENING',
        eventKey: 'recruitment.application.stage.changed',
        transition: async (id) =>
          `stage:${
            (
              await prisma.applicationStageHistory.findFirstOrThrow({
                where: { applicationId: id, tenantId },
                orderBy: { createdAt: 'desc' },
                select: { id: true },
              })
            ).id
          }`,
      },
      {
        name: 'loan submit',
        prepare: draftLoan,
        run: (id, user = approver) => loans.submit(user, id),
        status: loanStatus,
        before: 'DRAFT',
        after: 'SUBMITTED',
        transition: async (id) =>
          `submitted:${await updatedAtOf('loanRequest', id)}`,
        eventKey: 'LOAN_APPROVAL_REQUESTED',
        auditAction: 'LOAN_REQUEST_SUBMITTED',
      },
      {
        name: 'loan approve',
        prepare: submittedLoan,
        run: (id, user = approver) =>
          loans.approve(user, id, { approvedAmount: 1200 } as never),
        status: loanStatus,
        approval: (id) => approvalStatus('loan', id),
        before: 'SUBMITTED',
        after: 'ACTIVE',
        eventKey: 'LOAN_APPROVED',
        auditAction: 'LOAN_REQUEST_APPROVED',
      },
      {
        name: 'loan reject',
        prepare: submittedLoan,
        run: (id, user = approver) =>
          loans.reject(user, id, { reason: 'Not eligible' } as never),
        status: loanStatus,
        approval: (id) => approvalStatus('loan', id),
        before: 'SUBMITTED',
        after: 'REJECTED',
        eventKey: 'LOAN_REJECTED',
        auditAction: 'LOAN_REQUEST_REJECTED',
      },
      {
        name: 'loan settle',
        prepare: activeLoan,
        run: (id, user = approver) => loans.settle(user, id),
        status: loanStatus,
        before: 'ACTIVE',
        after: 'SETTLED',
        eventKey: 'LOAN_SETTLED',
        auditAction: 'LOAN_EARLY_SETTLED',
      },
      {
        name: 'claim submit',
        prepare: () => claimWithLine('DRAFT'),
        run: (id, user = approver) => claims.submitClaim(user, id),
        status: claimStatus,
        before: 'DRAFT',
        after: 'SUBMITTED',
        transition: async (id) =>
          `submitted:${await updatedAtOf('claimRequest', id)}`,
        eventKey: 'CLAIM_APPROVAL_REQUESTED',
        auditAction: 'CLAIM_SUBMITTED',
      },
      {
        name: 'claim approve (final)',
        prepare: async () => {
          const id = await claimWithLine('SUBMITTED');
          await claimApproval(id);
          return id;
        },
        run: (id, user = approver) => claims.approveManager(user, id, {}),
        status: claimStatus,
        approval: (id) => approvalStatus('claim', id),
        before: 'SUBMITTED',
        after: 'PAYROLL_APPROVED',
        eventKey: 'CLAIM_APPROVED',
        auditAction: 'CLAIM_APPROVED',
      },
      {
        name: 'claim approve (intermediate step raises approval-requested)',
        prepare: async () => {
          const id = await claimWithLine('SUBMITTED');
          await claimApproval(id, 2);
          return id;
        },
        run: (id, user = approver) => claims.approveManager(user, id, {}),
        status: claimStatus,
        approval: async (id) =>
          `${await approvalStatus('claim', id)}/${
            (
              await prisma.approvalRequest.findFirstOrThrow({
                where: { tenantId, moduleKey: 'claim', entityId: id },
                select: { currentStepId: true },
              })
            ).currentStepId
          }`,
        before: 'SUBMITTED',
        after: 'MANAGER_APPROVED',
        transition: async (id) =>
          `step-approved:${await updatedAtOf('claimRequest', id)}`,
        eventKey: 'CLAIM_APPROVAL_REQUESTED',
        auditAction: 'CLAIM_APPROVAL_STEP_APPROVED',
      },
      {
        name: 'claim reject',
        prepare: async () => {
          const id = await claimWithLine('SUBMITTED');
          await claimApproval(id);
          return id;
        },
        run: (id, user = approver) =>
          claims.rejectClaim(user, id, { reason: 'Not covered' } as never),
        status: claimStatus,
        approval: (id) => approvalStatus('claim', id),
        before: 'SUBMITTED',
        after: 'REJECTED',
        eventKey: 'CLAIM_REJECTED',
        auditAction: 'CLAIM_REJECTED',
      },
    ];

    const auditCount = (entityId: string, action?: string) =>
      action
        ? prisma.auditLog.count({ where: { tenantId, entityId, action } })
        : Promise.resolve(0);
    const tenantEvents = () =>
      prisma.outboxEvent.count({
        where: { tenantId, eventType: 'WORKFLOW_EVENT_RECEIVED' },
      });
    /** The id the event is about: the record itself, or the one the run created. */
    const eid = async (c: Case, id: string) =>
      c.entityId ? ((await c.entityId(id)) ?? '') : id;

    beforeAll(async () => {
      moduleRef = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(EmailService)
        .useValue({})
        .compile();
      app = moduleRef.createNestApplication();
      app.useGlobalPipes(
        new ValidationPipe({ whitelist: true, transform: true }),
      );
      await app.init();
      prisma = app.get(PrismaService);
      loans = app.get(LoansService);
      claims = app.get(ClaimsService);
      leave = app.get(LeaveService);
      attendance = app.get(AttendanceService);
      onboarding = app.get(OnboardingService);
      profiles = app.get(EmployeeProfilesService);
      timesheetWorkflow = app.get(TimesheetWorkflowService);
      recruitment = app.get(RecruitmentService);
      approvals = app.get(ApprovalsService);
      resolver = app.get(ApprovalMatrixResolverService);
      dispatch = app.get(WorkflowDispatchService);
      outboxDispatcher = app.get(OutboxDispatcherService);
      fixtures = new DbFixtures(prisma, 'wp3b');

      const tenant = await fixtures.createTenantWithBusinessUnit('wp3b');
      const other = await fixtures.createTenantWithBusinessUnit('wp3b-other');
      tenantId = tenant.id;
      otherTenantId = other.id;
      businessUnitId = tenant.businessUnitId;

      employeeUserId = await makeUser(tenantId, businessUnitId, 'emp');
      approverUserId = await makeUser(tenantId, businessUnitId, 'appr');
      const otherUserId = await makeUser(
        otherTenantId,
        other.businessUnitId,
        'other',
      );
      approver = asUser(approverUserId, tenantId);
      otherTenantApprover = asUser(otherUserId, otherTenantId);

      const employee = await prisma.employee.create({
        data: {
          tenantId,
          businessUnitId,
          userId: employeeUserId,
          employeeCode: `WP3B-${suffix}`,
          firstName: 'Wp3b',
          lastName: 'Employee',
          email: `wp3b-emp-${suffix}@example.test`,
          phone: '+97400000000',
          hireDate: new Date('2020-01-01T00:00:00.000Z'),
          employmentStatus: 'ACTIVE',
          workMode: 'HYBRID',
        },
        select: { id: true },
      });
      employeeId = employee.id;
      const claimType = await prisma.claimType.create({
        data: { tenantId, code: `WP3B-${suffix}`, name: 'WP3B claim type' },
        select: { id: true },
      });
      claimTypeId = claimType.id;
      employeeActor = asUser(employeeUserId, tenantId);
      attendanceActor = {
        ...employeeActor,
        permissionKeys: [
          'attendance.correction.create',
          'attendance.correction.readOwn',
          'attendance.correction.read',
        ],
      };
      attendanceAdmin = {
        ...approver,
        permissionKeys: [
          'attendance.manage',
          'attendance.correction.manage',
          'attendance.correction.read',
          'attendance.read.all',
        ],
      };
      timesheetAdmin = {
        ...approver,
        permissionKeys: [
          'timesheets.reject',
          'timesheets.reopen',
          'timesheets.read.all',
        ],
      };
      // The requester's line manager, so approver-targeted events have a recipient.
      const manager = await prisma.employee.create({
        data: {
          tenantId,
          businessUnitId,
          userId: approverUserId,
          employeeCode: `WP3B-M-${suffix}`,
          firstName: 'Wp3b',
          lastName: 'Manager',
          email: `wp3b-mgr-${suffix}@example.test`,
          phone: '+97400000002',
          hireDate: new Date('2019-01-01T00:00:00.000Z'),
          employmentStatus: 'ACTIVE',
          workMode: 'HYBRID',
        },
        select: { id: true },
      });
      await prisma.employee.update({
        where: { id: employeeId },
        data: { managerEmployeeId: manager.id },
      });
      const documentType = await prisma.documentType.create({
        data: { tenantId, key: `wp3b-${suffix}`, name: 'WP3B document type' },
        select: { id: true },
      });
      documentTypeId = documentType.id;
      const template = await prisma.onboardingTemplate.create({
        data: {
          tenantId,
          name: `WP3B template ${suffix}`,
          taskBlueprints: [
            { title: 'Welcome call', assignedUserId: approverUserId },
            { title: 'Laptop handover', assignedUserId: approverUserId },
          ],
        },
        select: { id: true },
      });
      onboardingTemplateId = template.id;
      const leaveType = await prisma.leaveType.create({
        data: {
          tenantId,
          name: `WP3B annual ${suffix}`,
          code: `WP3B-${suffix}`.toUpperCase(),
          category: 'ANNUAL',
        },
        select: { id: true },
      });
      leaveTypeId = leaveType.id;
      await prisma.leaveBalance.create({
        data: {
          tenantId,
          employeeId,
          leaveTypeId,
          totalAllocated: 1000,
          totalRemaining: 1000,
        },
      });
    });

    beforeEach(() => {
      process.env.WORKFLOW_EXECUTION_MODE = 'durable';
      jest.spyOn(resolver, 'resolveApprovalRoute').mockResolvedValue([
        {
          sequence: 1,
          approverType: 'USER',
          approvalMode: 'ANY_ONE',
          approvalGroupKey: null,
          approverRoleId: null,
          candidateUserIds: [approverUserId],
        },
      ] as never);
      // File storage and the document access gate are not what this suite is about.
      jest.spyOn(app.get(StorageService), 'saveFile').mockResolvedValue({
        storageKey: 'wp3b/documents/stored.pdf',
        storageProvider: 'LOCAL',
        checksumSha256: '0'.repeat(64),
      } as never);
      jest
        .spyOn(app.get(EmployeeAccessService), 'canUploadEmployeeDocument')
        .mockResolvedValue(true as never);
    });
    afterEach(() => {
      delete process.env.WORKFLOW_EXECUTION_MODE;

      jest.restoreAllMocks();
    });

    afterAll(async () => {
      try {
        await prisma.outboxEvent.deleteMany({
          where: { tenantId: { in: [tenantId, otherTenantId] } },
        });
        await fixtures.cleanup();
        await prisma.identity.deleteMany({
          where: { id: { in: identityIds } },
        });
      } finally {
        await app.close();
      }
    });

    describe.each(cases().map((c) => [c.name] as const))('%s', (name) => {
      const find = () => cases().find((c) => c.name === name) as Case;

      it('a failed enqueue rolls the business change back: record, approval and audit unchanged, no event', async () => {
        const c = find();
        const id = await c.prepare();
        const approvalBefore = c.approval ? await c.approval(id) : null;
        const auditBefore = await auditCount(id, c.auditAction);
        const eventsBefore = await tenantEvents();
        jest
          .spyOn(dispatch, 'enqueue')
          .mockRejectedValue(new Error('injected: outbox write failed'));

        await expect(c.run(id)).rejects.toThrow(
          'injected: outbox write failed',
        );

        expect(await c.status(id)).toBe(c.before);
        if (c.approval && !c.entityId)
          expect(await c.approval(id)).toBe(approvalBefore);
        expect(await auditCount(id, c.auditAction)).toBe(auditBefore);
        expect(await tenantEvents()).toBe(eventsBefore);
        if (c.entityId && c.before === 'NONE')
          expect(await c.entityId(id)).toBeNull();
      });

      it('commits the change and exactly one durable event in the same transaction', async () => {
        const c = find();
        const id = await c.prepare();

        await c.run(id);

        expect(await c.status(id)).toBe(c.after);
        const entity = await eid(c, id);
        const events = await outboxFor(entity);
        expect(events).toHaveLength(1);
        const payload = events[0].payload as Record<string, unknown>;
        expect(payload).toMatchObject({
          eventCode: c.eventKey,
          tenantId,
          relatedEntityId: entity,
        });
        expect(typeof payload.transitionId).toBe('string');
        expect((payload.transitionId as string).length).toBeGreaterThan(0);
        if (c.transition) {
          expect(payload.transitionId).toBe(await c.transition(entity));
        }
      });

      it('a replayed transition id adds no second event', async () => {
        const c = find();
        const id = await c.prepare();
        await c.run(id);
        const entity = await eid(c, id);
        const [stored] = await outboxFor(entity);

        const replay = await prisma.$transaction((tx) =>
          dispatch.enqueue(tx, stored.payload as never),
        );

        expect(replay.deduplicated).toBe(true);
        expect(await outboxFor(entity)).toHaveLength(1);
      });

      it('a delivery failure after commit never undoes the record', async () => {
        const c = find();
        const id = await c.prepare();
        await c.run(id);
        const entity = await eid(c, id);
        jest
          .spyOn(app.get(WorkflowRuntimeService), 'execute')
          .mockRejectedValue(new Error('injected: workflow delivery failed'));

        await outboxDispatcher.drain(50);

        expect(await c.status(id)).toBe(c.after);
        const [event] = await outboxFor(entity);
        expect(event.status).not.toBe('PROCESSED');
        expect(await outboxFor(entity)).toHaveLength(1);
      });

      it('is tenant-isolated: another tenant cannot act, and nothing is written', async () => {
        const c = find();
        const id = await c.prepare();
        const eventsBefore = await tenantEvents();

        await expect(c.run(id, otherTenantApprover)).rejects.toThrow();

        expect(await c.status(id)).toBe(c.before);
        expect(await tenantEvents()).toBe(eventsBefore);
        expect(
          await prisma.outboxEvent.count({
            where: { tenantId: otherTenantId },
          }),
        ).toBe(0);
      });

      it('outside durable mode nothing is enqueued in the transaction', async () => {
        delete process.env.WORKFLOW_EXECUTION_MODE;
        const c = find();
        const id = await c.prepare();
        const enqueue = jest.spyOn(dispatch, 'enqueue');

        await c.run(id);

        expect(enqueue).not.toHaveBeenCalled();
        expect(await c.status(id)).toBe(c.after);
      });
    });
  },
);
