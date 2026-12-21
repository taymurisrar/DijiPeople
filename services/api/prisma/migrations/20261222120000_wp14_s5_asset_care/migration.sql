-- CreateEnum
CREATE TYPE "WorkAssetReminderKind" AS ENUM ('WARRANTY_EXPIRING', 'MAINTENANCE_DUE');

-- CreateEnum
CREATE TYPE "WorkAssetReportKind" AS ENUM ('LOSS', 'DAMAGE');

-- CreateEnum
CREATE TYPE "WorkAssetReportStatus" AS ENUM ('OPEN', 'CLOSED');

-- CreateEnum
CREATE TYPE "WorkAssetReportOutcome" AS ENUM ('REPAIRED', 'RECOVERED', 'REPLACED', 'WRITTEN_OFF', 'NO_ACTION');

-- AlterTable
ALTER TABLE "WorkAssetMaintenance" ADD COLUMN     "scheduleId" TEXT;

-- CreateTable
CREATE TABLE "WorkAssetMaintenanceSchedule" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "type" "WorkAssetMaintenanceType" NOT NULL,
    "title" TEXT NOT NULL,
    "intervalDays" INTEGER NOT NULL,
    "nextDueOn" DATE NOT NULL,
    "leadDays" INTEGER NOT NULL DEFAULT 7,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkAssetMaintenanceSchedule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkAssetReminder" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "kind" "WorkAssetReminderKind" NOT NULL,
    "dueOn" DATE NOT NULL,
    "notifiedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkAssetReminder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkAssetReport" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "kind" "WorkAssetReportKind" NOT NULL,
    "severity" "WorkIncidentSeverity" NOT NULL,
    "description" TEXT NOT NULL,
    "occurredOn" DATE NOT NULL,
    "reportedByEmployeeId" TEXT NOT NULL,
    "holderEmployeeId" TEXT,
    "status" "WorkAssetReportStatus" NOT NULL DEFAULT 'OPEN',
    "outcome" "WorkAssetReportOutcome",
    "closureNote" TEXT,
    "closedAt" TIMESTAMP(3),
    "closedById" TEXT,
    "incidentId" TEXT,
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkAssetReport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WorkAssetMaintenanceSchedule_tenantId_idx" ON "WorkAssetMaintenanceSchedule"("tenantId");

-- CreateIndex
CREATE INDEX "WorkAssetMaintenanceSchedule_tenantId_assetId_idx" ON "WorkAssetMaintenanceSchedule"("tenantId", "assetId");

-- CreateIndex
CREATE INDEX "WorkAssetMaintenanceSchedule_tenantId_isActive_nextDueOn_idx" ON "WorkAssetMaintenanceSchedule"("tenantId", "isActive", "nextDueOn");

-- CreateIndex
CREATE INDEX "WorkAssetReminder_tenantId_idx" ON "WorkAssetReminder"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkAssetReminder_tenantId_assetId_kind_dueOn_key" ON "WorkAssetReminder"("tenantId", "assetId", "kind", "dueOn");

-- CreateIndex
CREATE INDEX "WorkAssetReport_tenantId_idx" ON "WorkAssetReport"("tenantId");

-- CreateIndex
CREATE INDEX "WorkAssetReport_tenantId_assetId_idx" ON "WorkAssetReport"("tenantId", "assetId");

-- CreateIndex
CREATE INDEX "WorkAssetReport_tenantId_status_idx" ON "WorkAssetReport"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "WorkAssetMaintenance_scheduleId_plannedFor_key" ON "WorkAssetMaintenance"("scheduleId", "plannedFor");

-- AddForeignKey
ALTER TABLE "WorkAssetMaintenanceSchedule" ADD CONSTRAINT "WorkAssetMaintenanceSchedule_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkAssetMaintenanceSchedule" ADD CONSTRAINT "WorkAssetMaintenanceSchedule_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "WorkAsset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkAssetReminder" ADD CONSTRAINT "WorkAssetReminder_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkAssetReminder" ADD CONSTRAINT "WorkAssetReminder_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "WorkAsset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkAssetReport" ADD CONSTRAINT "WorkAssetReport_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkAssetReport" ADD CONSTRAINT "WorkAssetReport_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "WorkAsset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkAssetReport" ADD CONSTRAINT "WorkAssetReport_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "WorkIncident"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkAssetMaintenance" ADD CONSTRAINT "WorkAssetMaintenance_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "WorkAssetMaintenanceSchedule"("id") ON DELETE SET NULL ON UPDATE CASCADE;

