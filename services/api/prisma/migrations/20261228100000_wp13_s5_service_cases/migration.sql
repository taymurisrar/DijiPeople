-- CreateEnum
CREATE TYPE "ServiceCaseStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'PENDING_REQUESTER', 'RESOLVED', 'CLOSED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ServiceCaseSlaState" AS ENUM ('NONE', 'RUNNING', 'PAUSED', 'STOPPED');

-- CreateEnum
CREATE TYPE "ServiceCaseQueueRole" AS ENUM ('HANDLER', 'LEAD');

-- CreateEnum
CREATE TYPE "ServiceCaseVisibility" AS ENUM ('REQUESTER', 'INTERNAL');

-- CreateEnum
CREATE TYPE "ServiceCaseEventKind" AS ENUM ('SUBMITTED', 'ROUTED', 'ASSIGNED', 'STATUS_CHANGED', 'COMMENT', 'SLA_PAUSED', 'SLA_RESUMED', 'SLA_BREACHED', 'ESCALATED', 'ATTACHMENT_ADDED', 'RESOLVED', 'REOPENED', 'CLOSED', 'CANCELLED');

-- AlterEnum
ALTER TYPE "SlaStatus" ADD VALUE 'PAUSED';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "SlaEventType" ADD VALUE 'PAUSED';
ALTER TYPE "SlaEventType" ADD VALUE 'RESUMED';

-- CreateTable
CREATE TABLE "ServiceCaseQueue" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "startMinute" INTEGER NOT NULL DEFAULT 540,
    "endMinute" INTEGER NOT NULL DEFAULT 1020,
    "createdById" TEXT NOT NULL,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ServiceCaseQueue_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServiceCaseQueueMember" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "queueId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "ServiceCaseQueueRole" NOT NULL DEFAULT 'HANDLER',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ServiceCaseQueueMember_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServiceCaseRoute" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "typeId" TEXT NOT NULL,
    "queueId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ServiceCaseRoute_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServiceCase" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "caseNumber" INTEGER NOT NULL,
    "requestId" TEXT NOT NULL,
    "requesterUserId" TEXT NOT NULL,
    "queueId" TEXT,
    "ownerUserId" TEXT,
    "subject" TEXT NOT NULL,
    "status" "ServiceCaseStatus" NOT NULL DEFAULT 'OPEN',
    "slaPolicyId" TEXT,
    "workflowId" TEXT,
    "slaState" "ServiceCaseSlaState" NOT NULL DEFAULT 'NONE',
    "slaTargetMinutes" INTEGER,
    "slaConsumedMinutes" INTEGER NOT NULL DEFAULT 0,
    "slaRunningSince" TIMESTAMP(3),
    "slaDueAt" TIMESTAMP(3),
    "slaBreachedAt" TIMESTAMP(3),
    "escalationLevel" INTEGER NOT NULL DEFAULT 0,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "resolution" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ServiceCase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServiceCaseEvent" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "kind" "ServiceCaseEventKind" NOT NULL,
    "visibility" "ServiceCaseVisibility" NOT NULL DEFAULT 'REQUESTER',
    "actorUserId" TEXT,
    "body" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ServiceCaseEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServiceCaseAttachment" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "eventId" TEXT,
    "visibility" "ServiceCaseVisibility" NOT NULL DEFAULT 'REQUESTER',
    "uploadedByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ServiceCaseAttachment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ServiceCaseQueue_tenantId_idx" ON "ServiceCaseQueue"("tenantId");

-- CreateIndex
CREATE INDEX "ServiceCaseQueue_tenantId_isActive_idx" ON "ServiceCaseQueue"("tenantId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "ServiceCaseQueue_tenantId_name_key" ON "ServiceCaseQueue"("tenantId", "name");

-- CreateIndex
CREATE INDEX "ServiceCaseQueueMember_tenantId_idx" ON "ServiceCaseQueueMember"("tenantId");

-- CreateIndex
CREATE INDEX "ServiceCaseQueueMember_tenantId_userId_idx" ON "ServiceCaseQueueMember"("tenantId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "ServiceCaseQueueMember_queueId_userId_key" ON "ServiceCaseQueueMember"("queueId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "ServiceCaseRoute_typeId_key" ON "ServiceCaseRoute"("typeId");

-- CreateIndex
CREATE INDEX "ServiceCaseRoute_tenantId_idx" ON "ServiceCaseRoute"("tenantId");

-- CreateIndex
CREATE INDEX "ServiceCaseRoute_tenantId_queueId_idx" ON "ServiceCaseRoute"("tenantId", "queueId");

-- CreateIndex
CREATE UNIQUE INDEX "ServiceCase_requestId_key" ON "ServiceCase"("requestId");

-- CreateIndex
CREATE INDEX "ServiceCase_tenantId_idx" ON "ServiceCase"("tenantId");

-- CreateIndex
CREATE INDEX "ServiceCase_tenantId_requesterUserId_submittedAt_idx" ON "ServiceCase"("tenantId", "requesterUserId", "submittedAt");

-- CreateIndex
CREATE INDEX "ServiceCase_tenantId_queueId_status_idx" ON "ServiceCase"("tenantId", "queueId", "status");

-- CreateIndex
CREATE INDEX "ServiceCase_tenantId_ownerUserId_idx" ON "ServiceCase"("tenantId", "ownerUserId");

-- CreateIndex
CREATE INDEX "ServiceCase_tenantId_slaState_slaDueAt_idx" ON "ServiceCase"("tenantId", "slaState", "slaDueAt");

-- CreateIndex
CREATE UNIQUE INDEX "ServiceCase_tenantId_caseNumber_key" ON "ServiceCase"("tenantId", "caseNumber");

-- CreateIndex
CREATE INDEX "ServiceCaseEvent_tenantId_idx" ON "ServiceCaseEvent"("tenantId");

-- CreateIndex
CREATE INDEX "ServiceCaseEvent_tenantId_caseId_createdAt_idx" ON "ServiceCaseEvent"("tenantId", "caseId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ServiceCaseAttachment_documentId_key" ON "ServiceCaseAttachment"("documentId");

-- CreateIndex
CREATE INDEX "ServiceCaseAttachment_tenantId_idx" ON "ServiceCaseAttachment"("tenantId");

-- CreateIndex
CREATE INDEX "ServiceCaseAttachment_tenantId_caseId_idx" ON "ServiceCaseAttachment"("tenantId", "caseId");

-- AddForeignKey
ALTER TABLE "ServiceCaseQueue" ADD CONSTRAINT "ServiceCaseQueue_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceCaseQueueMember" ADD CONSTRAINT "ServiceCaseQueueMember_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceCaseQueueMember" ADD CONSTRAINT "ServiceCaseQueueMember_queueId_fkey" FOREIGN KEY ("queueId") REFERENCES "ServiceCaseQueue"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceCaseRoute" ADD CONSTRAINT "ServiceCaseRoute_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceCaseRoute" ADD CONSTRAINT "ServiceCaseRoute_typeId_fkey" FOREIGN KEY ("typeId") REFERENCES "ServiceRequestType"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceCaseRoute" ADD CONSTRAINT "ServiceCaseRoute_queueId_fkey" FOREIGN KEY ("queueId") REFERENCES "ServiceCaseQueue"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceCase" ADD CONSTRAINT "ServiceCase_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceCase" ADD CONSTRAINT "ServiceCase_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "ServiceRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceCase" ADD CONSTRAINT "ServiceCase_queueId_fkey" FOREIGN KEY ("queueId") REFERENCES "ServiceCaseQueue"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceCaseEvent" ADD CONSTRAINT "ServiceCaseEvent_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceCaseEvent" ADD CONSTRAINT "ServiceCaseEvent_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "ServiceCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceCaseAttachment" ADD CONSTRAINT "ServiceCaseAttachment_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceCaseAttachment" ADD CONSTRAINT "ServiceCaseAttachment_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "ServiceCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceCaseAttachment" ADD CONSTRAINT "ServiceCaseAttachment_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceCaseAttachment" ADD CONSTRAINT "ServiceCaseAttachment_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "ServiceCaseEvent"("id") ON DELETE SET NULL ON UPDATE CASCADE;

