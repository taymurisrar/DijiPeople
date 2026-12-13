-- DP-MASTER WP-15.S1, WP-29.S1, WP-09.S3, WP-28.S4, WP-06.S4: labor rates, stakeholder digests, rosters/swaps/open shifts, discussion threads, project templates and closure. Additive only.

-- CreateEnum
CREATE TYPE "LaborRateKind" AS ENUM ('COST', 'BILLABLE');

-- CreateEnum
CREATE TYPE "DigestAudience" AS ENUM ('EXECUTIVE', 'MANAGER', 'PROJECT', 'CUSTOMER');

-- CreateEnum
CREATE TYPE "DigestCadence" AS ENUM ('DAILY', 'WEEKLY', 'MONTHLY', 'EXCEPTION_ONLY');

-- CreateEnum
CREATE TYPE "DigestChannel" AS ENUM ('IN_APP', 'EMAIL');

-- CreateEnum
CREATE TYPE "DigestRunStatus" AS ENUM ('PENDING_APPROVAL', 'READY', 'DELIVERED', 'SUPPRESSED', 'FAILED');

-- CreateEnum
CREATE TYPE "RosterEntrySource" AS ENUM ('MANUAL', 'SWAP', 'OPEN_SHIFT');

-- CreateEnum
CREATE TYPE "ShiftSwapStatus" AS ENUM ('PENDING_COUNTERPART', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "OpenShiftStatus" AS ENUM ('OPEN', 'CLAIMED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "DiscussionKind" AS ENUM ('COMMENT', 'QUESTION', 'ANSWER');

-- CreateEnum
CREATE TYPE "ProjectClosureStatus" AS ENUM ('IN_REVIEW', 'CLOSED', 'REOPENED');

-- CreateTable
CREATE TABLE "LaborRate" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "kind" "LaborRateKind" NOT NULL,
    "amount" DECIMAL(14,4) NOT NULL,
    "currency" TEXT NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "effectiveTo" DATE,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LaborRate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DigestSubscription" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "audience" "DigestAudience" NOT NULL,
    "cadence" "DigestCadence" NOT NULL,
    "channel" "DigestChannel" NOT NULL DEFAULT 'IN_APP',
    "projectId" TEXT,
    "teamId" TEXT,
    "customerId" TEXT,
    "sendWeekdays" INTEGER[],
    "sendMinutes" INTEGER NOT NULL DEFAULT 480,
    "timezone" TEXT NOT NULL DEFAULT 'UTC',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DigestSubscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DigestRun" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "periodKey" TEXT NOT NULL,
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "status" "DigestRunStatus" NOT NULL DEFAULT 'READY',
    "contentHash" TEXT,
    "itemCount" INTEGER NOT NULL DEFAULT 0,
    "requiresApproval" BOOLEAN NOT NULL DEFAULT false,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "deliveredAt" TIMESTAMP(3),
    "failureReason" TEXT,
    "content" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DigestRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RosterEntry" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "forDate" DATE NOT NULL,
    "shiftTemplateId" TEXT,
    "isOff" BOOLEAN NOT NULL DEFAULT false,
    "source" "RosterEntrySource" NOT NULL DEFAULT 'MANUAL',
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RosterEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShiftSwapRequest" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "requesterEmployeeId" TEXT NOT NULL,
    "counterpartEmployeeId" TEXT NOT NULL,
    "requesterDate" DATE NOT NULL,
    "counterpartDate" DATE NOT NULL,
    "status" "ShiftSwapStatus" NOT NULL DEFAULT 'PENDING_COUNTERPART',
    "reason" TEXT,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShiftSwapRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OpenShift" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "forDate" DATE NOT NULL,
    "shiftTemplateId" TEXT NOT NULL,
    "teamId" TEXT,
    "status" "OpenShiftStatus" NOT NULL DEFAULT 'OPEN',
    "claimedByEmployeeId" TEXT,
    "claimedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OpenShift_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkDiscussionMessage" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "decisionId" TEXT,
    "meetingId" TEXT,
    "parentId" TEXT,
    "kind" "DiscussionKind" NOT NULL DEFAULT 'COMMENT',
    "body" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "resolvedAt" TIMESTAMP(3),
    "resolvedById" TEXT,
    "editedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkDiscussionMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProjectTemplate" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "definition" JSONB NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProjectTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProjectClosure" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "status" "ProjectClosureStatus" NOT NULL DEFAULT 'IN_REVIEW',
    "reviewNote" TEXT,
    "openItemsAtClose" INTEGER NOT NULL DEFAULT 0,
    "reassignedItems" INTEGER NOT NULL DEFAULT 0,
    "closedById" TEXT,
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProjectClosure_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "LaborRate_tenantId_employeeId_kind_idx" ON "LaborRate"("tenantId", "employeeId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "LaborRate_tenantId_employeeId_kind_effectiveFrom_key" ON "LaborRate"("tenantId", "employeeId", "kind", "effectiveFrom");

-- CreateIndex
CREATE INDEX "DigestSubscription_tenantId_isActive_cadence_idx" ON "DigestSubscription"("tenantId", "isActive", "cadence");

-- CreateIndex
CREATE UNIQUE INDEX "DigestSubscription_tenantId_userId_audience_projectId_teamI_key" ON "DigestSubscription"("tenantId", "userId", "audience", "projectId", "teamId", "customerId", "cadence");

-- CreateIndex
CREATE INDEX "DigestRun_tenantId_status_createdAt_idx" ON "DigestRun"("tenantId", "status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "DigestRun_subscriptionId_periodKey_key" ON "DigestRun"("subscriptionId", "periodKey");

-- CreateIndex
CREATE INDEX "RosterEntry_tenantId_forDate_idx" ON "RosterEntry"("tenantId", "forDate");

-- CreateIndex
CREATE UNIQUE INDEX "RosterEntry_tenantId_employeeId_forDate_key" ON "RosterEntry"("tenantId", "employeeId", "forDate");

-- CreateIndex
CREATE INDEX "ShiftSwapRequest_tenantId_status_createdAt_idx" ON "ShiftSwapRequest"("tenantId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "ShiftSwapRequest_tenantId_requesterEmployeeId_idx" ON "ShiftSwapRequest"("tenantId", "requesterEmployeeId");

-- CreateIndex
CREATE INDEX "ShiftSwapRequest_tenantId_counterpartEmployeeId_idx" ON "ShiftSwapRequest"("tenantId", "counterpartEmployeeId");

-- CreateIndex
CREATE INDEX "OpenShift_tenantId_status_forDate_idx" ON "OpenShift"("tenantId", "status", "forDate");

-- CreateIndex
CREATE INDEX "WorkDiscussionMessage_tenantId_decisionId_createdAt_idx" ON "WorkDiscussionMessage"("tenantId", "decisionId", "createdAt");

-- CreateIndex
CREATE INDEX "WorkDiscussionMessage_tenantId_meetingId_createdAt_idx" ON "WorkDiscussionMessage"("tenantId", "meetingId", "createdAt");

-- CreateIndex
CREATE INDEX "ProjectTemplate_tenantId_isActive_idx" ON "ProjectTemplate"("tenantId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectTemplate_tenantId_key_key" ON "ProjectTemplate"("tenantId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectClosure_projectId_key" ON "ProjectClosure"("projectId");

-- CreateIndex
CREATE INDEX "ProjectClosure_tenantId_status_idx" ON "ProjectClosure"("tenantId", "status");

-- AddForeignKey
ALTER TABLE "LaborRate" ADD CONSTRAINT "LaborRate_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LaborRate" ADD CONSTRAINT "LaborRate_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DigestSubscription" ADD CONSTRAINT "DigestSubscription_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DigestRun" ADD CONSTRAINT "DigestRun_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DigestRun" ADD CONSTRAINT "DigestRun_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "DigestSubscription"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RosterEntry" ADD CONSTRAINT "RosterEntry_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShiftSwapRequest" ADD CONSTRAINT "ShiftSwapRequest_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OpenShift" ADD CONSTRAINT "OpenShift_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkDiscussionMessage" ADD CONSTRAINT "WorkDiscussionMessage_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkDiscussionMessage" ADD CONSTRAINT "WorkDiscussionMessage_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "WorkDiscussionMessage"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectTemplate" ADD CONSTRAINT "ProjectTemplate_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectClosure" ADD CONSTRAINT "ProjectClosure_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectClosure" ADD CONSTRAINT "ProjectClosure_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
