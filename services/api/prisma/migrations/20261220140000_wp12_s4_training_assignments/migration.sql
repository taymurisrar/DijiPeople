-- CreateEnum
CREATE TYPE "TrainingAssignmentStatus" AS ENUM ('ASSIGNED', 'IN_PROGRESS', 'SUBMITTED', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "TrainingAssignmentSource" AS ENUM ('MANUAL', 'RULE');

-- CreateTable
CREATE TABLE "TrainingAssignment" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "status" "TrainingAssignmentStatus" NOT NULL DEFAULT 'ASSIGNED',
    "source" "TrainingAssignmentSource" NOT NULL DEFAULT 'MANUAL',
    "ruleId" TEXT,
    "isMandatory" BOOLEAN NOT NULL DEFAULT false,
    "countsAsWorkTime" BOOLEAN NOT NULL DEFAULT false,
    "requiresApproval" BOOLEAN NOT NULL DEFAULT false,
    "dueOn" DATE,
    "startedAt" TIMESTAMP(3),
    "submittedAt" TIMESTAMP(3),
    "evidenceNote" TEXT,
    "evidenceDocumentId" TEXT,
    "claimedMinutes" INTEGER,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "completedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "cancelledById" TEXT,
    "contributionEntryId" TEXT,
    "assignedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TrainingAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TrainingProgress" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "assignmentId" TEXT NOT NULL,
    "contentItemId" TEXT NOT NULL,
    "completedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TrainingProgress_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TrainingAssignmentRule" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "roleKeys" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "levelIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "onlyJoinersFrom" DATE,
    "dueInDays" INTEGER NOT NULL DEFAULT 30,
    "isMandatory" BOOLEAN NOT NULL DEFAULT true,
    "countsAsWorkTime" BOOLEAN NOT NULL DEFAULT false,
    "requiresApproval" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TrainingAssignmentRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TrainingReminder" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "assignmentId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TrainingReminder_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TrainingAssignment_tenantId_idx" ON "TrainingAssignment"("tenantId");

-- CreateIndex
CREATE INDEX "TrainingAssignment_tenantId_employeeId_status_idx" ON "TrainingAssignment"("tenantId", "employeeId", "status");

-- CreateIndex
CREATE INDEX "TrainingAssignment_tenantId_status_dueOn_idx" ON "TrainingAssignment"("tenantId", "status", "dueOn");

-- CreateIndex
CREATE INDEX "TrainingAssignment_tenantId_courseId_idx" ON "TrainingAssignment"("tenantId", "courseId");

-- CreateIndex
CREATE UNIQUE INDEX "TrainingAssignment_ruleId_employeeId_key" ON "TrainingAssignment"("ruleId", "employeeId");

-- CreateIndex
CREATE INDEX "TrainingProgress_tenantId_idx" ON "TrainingProgress"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "TrainingProgress_assignmentId_contentItemId_key" ON "TrainingProgress"("assignmentId", "contentItemId");

-- CreateIndex
CREATE INDEX "TrainingAssignmentRule_tenantId_idx" ON "TrainingAssignmentRule"("tenantId");

-- CreateIndex
CREATE INDEX "TrainingAssignmentRule_tenantId_isActive_idx" ON "TrainingAssignmentRule"("tenantId", "isActive");

-- CreateIndex
CREATE INDEX "TrainingReminder_tenantId_idx" ON "TrainingReminder"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "TrainingReminder_assignmentId_kind_key" ON "TrainingReminder"("assignmentId", "kind");

-- AddForeignKey
ALTER TABLE "TrainingAssignment" ADD CONSTRAINT "TrainingAssignment_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrainingAssignment" ADD CONSTRAINT "TrainingAssignment_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "TrainingCourse"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrainingAssignment" ADD CONSTRAINT "TrainingAssignment_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "TrainingCourseVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrainingAssignment" ADD CONSTRAINT "TrainingAssignment_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrainingAssignment" ADD CONSTRAINT "TrainingAssignment_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "TrainingAssignmentRule"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrainingProgress" ADD CONSTRAINT "TrainingProgress_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrainingProgress" ADD CONSTRAINT "TrainingProgress_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES "TrainingAssignment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrainingProgress" ADD CONSTRAINT "TrainingProgress_contentItemId_fkey" FOREIGN KEY ("contentItemId") REFERENCES "TrainingContentItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrainingAssignmentRule" ADD CONSTRAINT "TrainingAssignmentRule_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrainingAssignmentRule" ADD CONSTRAINT "TrainingAssignmentRule_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "TrainingCourse"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrainingReminder" ADD CONSTRAINT "TrainingReminder_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrainingReminder" ADD CONSTRAINT "TrainingReminder_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES "TrainingAssignment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

