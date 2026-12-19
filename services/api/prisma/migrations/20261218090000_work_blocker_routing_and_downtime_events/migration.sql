-- CreateEnum
CREATE TYPE "WorkDowntimeKind" AS ENUM ('EQUIPMENT_FAILURE', 'PLANNED_MAINTENANCE', 'SYSTEM_OUTAGE', 'UTILITY_OR_FACILITY', 'OTHER');

-- CreateEnum
CREATE TYPE "WorkDowntimeStatus" AS ENUM ('ACTIVE', 'VOIDED');

-- AlterTable
ALTER TABLE "WorkItemBlocker" ADD COLUMN     "routeVersion" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "routedQueueId" TEXT,
ADD COLUMN     "routedTeamId" TEXT;

-- CreateTable
CREATE TABLE "WorkBlockerReroute" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "blockerId" TEXT NOT NULL,
    "fromTeamId" TEXT,
    "fromQueueId" TEXT,
    "fromOwnerEmployeeId" TEXT,
    "fromDueAt" TIMESTAMP(3),
    "toTeamId" TEXT,
    "toQueueId" TEXT,
    "toOwnerEmployeeId" TEXT,
    "toDueAt" TIMESTAMP(3),
    "reason" TEXT NOT NULL,
    "routedByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkBlockerReroute_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkDowntimeEvent" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "assetName" TEXT NOT NULL,
    "assetCode" TEXT,
    "kind" "WorkDowntimeKind" NOT NULL,
    "cause" "WorkBlockerCause" NOT NULL DEFAULT 'UNDETERMINED',
    "causeSetById" TEXT,
    "reason" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3),
    "scheduleId" TEXT,
    "shiftTemplateId" TEXT,
    "affectedEmployeeIds" TEXT[],
    "affectedWorkItemIds" TEXT[],
    "status" "WorkDowntimeStatus" NOT NULL DEFAULT 'ACTIVE',
    "voidedAt" TIMESTAMP(3),
    "voidedById" TEXT,
    "voidReason" TEXT,
    "reportedById" TEXT,
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkDowntimeEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WorkBlockerReroute_tenantId_blockerId_createdAt_idx" ON "WorkBlockerReroute"("tenantId", "blockerId", "createdAt");

-- CreateIndex
CREATE INDEX "WorkDowntimeEvent_tenantId_status_startsAt_idx" ON "WorkDowntimeEvent"("tenantId", "status", "startsAt");

-- CreateIndex
CREATE INDEX "WorkDowntimeEvent_tenantId_scheduleId_status_idx" ON "WorkDowntimeEvent"("tenantId", "scheduleId", "status");

-- CreateIndex
CREATE INDEX "WorkDowntimeEvent_tenantId_reportedById_idx" ON "WorkDowntimeEvent"("tenantId", "reportedById");

-- CreateIndex
CREATE INDEX "WorkItemBlocker_tenantId_routedTeamId_status_idx" ON "WorkItemBlocker"("tenantId", "routedTeamId", "status");

-- CreateIndex
CREATE INDEX "WorkItemBlocker_tenantId_routedQueueId_status_idx" ON "WorkItemBlocker"("tenantId", "routedQueueId", "status");

-- AddForeignKey
ALTER TABLE "WorkBlockerReroute" ADD CONSTRAINT "WorkBlockerReroute_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkBlockerReroute" ADD CONSTRAINT "WorkBlockerReroute_blockerId_fkey" FOREIGN KEY ("blockerId") REFERENCES "WorkItemBlocker"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkDowntimeEvent" ADD CONSTRAINT "WorkDowntimeEvent_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

