-- CreateEnum
CREATE TYPE "WorkIncidentKind" AS ENUM ('INCIDENT', 'HAZARD', 'NEAR_MISS');

-- CreateEnum
CREATE TYPE "WorkIncidentSeverity" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');

-- CreateEnum
CREATE TYPE "WorkIncidentStatus" AS ENUM ('REPORTED', 'INVESTIGATING', 'CLOSED', 'VOIDED');

-- CreateEnum
CREATE TYPE "WorkIncidentActionKind" AS ENUM ('CORRECTIVE', 'PREVENTIVE');

-- CreateEnum
CREATE TYPE "WorkIncidentActionStatus" AS ENUM ('OPEN', 'COMPLETED', 'VERIFIED', 'CLOSED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "WorkServiceFeedbackStatus" AS ENUM ('NEW', 'ACKNOWLEDGED');

-- CreateTable
CREATE TABLE "WorkIncident" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "kind" "WorkIncidentKind" NOT NULL,
    "severity" "WorkIncidentSeverity" NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "locationId" TEXT,
    "workItemId" TEXT,
    "assetId" TEXT,
    "downtimeEventId" TEXT,
    "reporterEmployeeId" TEXT NOT NULL,
    "anonymous" BOOLEAN NOT NULL DEFAULT false,
    "status" "WorkIncidentStatus" NOT NULL DEFAULT 'REPORTED',
    "investigatorEmployeeId" TEXT,
    "investigatorAssignedAt" TIMESTAMP(3),
    "investigatorAssignedById" TEXT,
    "findings" TEXT,
    "rootCause" TEXT,
    "rootCauseClass" "WorkBlockerCause",
    "closedAt" TIMESTAMP(3),
    "closedById" TEXT,
    "closureNote" TEXT,
    "reopenCount" INTEGER NOT NULL DEFAULT 0,
    "voidedAt" TIMESTAMP(3),
    "voidedById" TEXT,
    "voidReason" TEXT,
    "voidedByReporter" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkIncident_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkIncidentAction" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "incidentId" TEXT NOT NULL,
    "kind" "WorkIncidentActionKind" NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "ownerEmployeeId" TEXT NOT NULL,
    "dueDate" TIMESTAMP(3) NOT NULL,
    "status" "WorkIncidentActionStatus" NOT NULL DEFAULT 'OPEN',
    "completedAt" TIMESTAMP(3),
    "completedById" TEXT,
    "completionNote" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "verifiedById" TEXT,
    "verificationNote" TEXT,
    "closedAt" TIMESTAMP(3),
    "closedById" TEXT,
    "closureNote" TEXT,
    "cancelReason" TEXT,
    "reopenCount" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkIncidentAction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkServiceFeedback" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "rating" INTEGER NOT NULL,
    "category" TEXT,
    "comment" TEXT NOT NULL,
    "workItemId" TEXT,
    "incidentId" TEXT,
    "recordedByEmployeeId" TEXT NOT NULL,
    "anonymous" BOOLEAN NOT NULL DEFAULT false,
    "status" "WorkServiceFeedbackStatus" NOT NULL DEFAULT 'NEW',
    "acknowledgedAt" TIMESTAMP(3),
    "acknowledgedById" TEXT,
    "acknowledgeNote" TEXT,
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkServiceFeedback_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WorkIncident_tenantId_status_occurredAt_idx" ON "WorkIncident"("tenantId", "status", "occurredAt");

-- CreateIndex
CREATE INDEX "WorkIncident_tenantId_reporterEmployeeId_idx" ON "WorkIncident"("tenantId", "reporterEmployeeId");

-- CreateIndex
CREATE INDEX "WorkIncident_tenantId_investigatorEmployeeId_status_idx" ON "WorkIncident"("tenantId", "investigatorEmployeeId", "status");

-- CreateIndex
CREATE INDEX "WorkIncident_tenantId_severity_status_idx" ON "WorkIncident"("tenantId", "severity", "status");

-- CreateIndex
CREATE INDEX "WorkIncident_tenantId_assetId_idx" ON "WorkIncident"("tenantId", "assetId");

-- CreateIndex
CREATE INDEX "WorkIncident_tenantId_workItemId_idx" ON "WorkIncident"("tenantId", "workItemId");

-- CreateIndex
CREATE INDEX "WorkIncidentAction_tenantId_status_dueDate_idx" ON "WorkIncidentAction"("tenantId", "status", "dueDate");

-- CreateIndex
CREATE INDEX "WorkIncidentAction_tenantId_ownerEmployeeId_status_idx" ON "WorkIncidentAction"("tenantId", "ownerEmployeeId", "status");

-- CreateIndex
CREATE INDEX "WorkIncidentAction_tenantId_incidentId_idx" ON "WorkIncidentAction"("tenantId", "incidentId");

-- CreateIndex
CREATE INDEX "WorkServiceFeedback_tenantId_status_createdAt_idx" ON "WorkServiceFeedback"("tenantId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "WorkServiceFeedback_tenantId_recordedByEmployeeId_idx" ON "WorkServiceFeedback"("tenantId", "recordedByEmployeeId");

-- CreateIndex
CREATE INDEX "WorkServiceFeedback_tenantId_workItemId_idx" ON "WorkServiceFeedback"("tenantId", "workItemId");

-- AddForeignKey
ALTER TABLE "WorkIncident" ADD CONSTRAINT "WorkIncident_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkIncident" ADD CONSTRAINT "WorkIncident_workItemId_fkey" FOREIGN KEY ("workItemId") REFERENCES "WorkItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkIncident" ADD CONSTRAINT "WorkIncident_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "WorkAsset"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkIncident" ADD CONSTRAINT "WorkIncident_downtimeEventId_fkey" FOREIGN KEY ("downtimeEventId") REFERENCES "WorkDowntimeEvent"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkIncidentAction" ADD CONSTRAINT "WorkIncidentAction_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkIncidentAction" ADD CONSTRAINT "WorkIncidentAction_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "WorkIncident"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkServiceFeedback" ADD CONSTRAINT "WorkServiceFeedback_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkServiceFeedback" ADD CONSTRAINT "WorkServiceFeedback_workItemId_fkey" FOREIGN KEY ("workItemId") REFERENCES "WorkItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkServiceFeedback" ADD CONSTRAINT "WorkServiceFeedback_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "WorkIncident"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Rating bounds.
ALTER TABLE "WorkServiceFeedback" ADD CONSTRAINT "WorkServiceFeedback_rating_range" CHECK ("rating" BETWEEN 1 AND 5);
