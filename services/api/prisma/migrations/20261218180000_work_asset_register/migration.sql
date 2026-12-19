-- CreateEnum
CREATE TYPE "WorkAssetStatus" AS ENUM ('ACTIVE', 'RETIRED');

-- CreateEnum
CREATE TYPE "WorkAssetAssigneeKind" AS ENUM ('EMPLOYEE', 'TEAM', 'LOCATION');

-- CreateEnum
CREATE TYPE "WorkAssetMaintenanceType" AS ENUM ('PREVENTIVE', 'CORRECTIVE', 'INSPECTION');

-- CreateEnum
CREATE TYPE "WorkAssetMaintenanceStatus" AS ENUM ('PLANNED', 'COMPLETED', 'VOIDED');

-- AlterTable
ALTER TABLE "WorkDowntimeEvent" ADD COLUMN     "assetId" TEXT;

-- CreateTable
CREATE TABLE "WorkAsset" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT,
    "description" TEXT,
    "status" "WorkAssetStatus" NOT NULL DEFAULT 'ACTIVE',
    "locationId" TEXT,
    "ownerEmployeeId" TEXT,
    "retiredAt" TIMESTAMP(3),
    "retiredById" TEXT,
    "retireReason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkAsset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkAssetAssignment" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "assigneeKind" "WorkAssetAssigneeKind" NOT NULL,
    "assigneeId" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3),
    "note" TEXT,
    "assignedById" TEXT,
    "endedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkAssetAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkAssetMaintenance" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "type" "WorkAssetMaintenanceType" NOT NULL,
    "status" "WorkAssetMaintenanceStatus" NOT NULL DEFAULT 'PLANNED',
    "plannedFor" TIMESTAMP(3),
    "performedAt" TIMESTAMP(3),
    "performedByEmployeeId" TEXT,
    "notes" TEXT,
    "downtimeEventId" TEXT,
    "completedById" TEXT,
    "voidedAt" TIMESTAMP(3),
    "voidedById" TEXT,
    "voidReason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkAssetMaintenance_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WorkAsset_tenantId_idx" ON "WorkAsset"("tenantId");

-- CreateIndex
CREATE INDEX "WorkAsset_tenantId_status_idx" ON "WorkAsset"("tenantId", "status");

-- CreateIndex
CREATE INDEX "WorkAsset_tenantId_locationId_idx" ON "WorkAsset"("tenantId", "locationId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkAsset_tenantId_key_key" ON "WorkAsset"("tenantId", "key");

-- CreateIndex
CREATE INDEX "WorkAssetAssignment_tenantId_idx" ON "WorkAssetAssignment"("tenantId");

-- CreateIndex
CREATE INDEX "WorkAssetAssignment_tenantId_assetId_startsAt_idx" ON "WorkAssetAssignment"("tenantId", "assetId", "startsAt");

-- CreateIndex
CREATE INDEX "WorkAssetAssignment_tenantId_assigneeKind_assigneeId_idx" ON "WorkAssetAssignment"("tenantId", "assigneeKind", "assigneeId");

-- CreateIndex
CREATE INDEX "WorkAssetMaintenance_tenantId_idx" ON "WorkAssetMaintenance"("tenantId");

-- CreateIndex
CREATE INDEX "WorkAssetMaintenance_tenantId_assetId_status_idx" ON "WorkAssetMaintenance"("tenantId", "assetId", "status");

-- CreateIndex
CREATE INDEX "WorkAssetMaintenance_tenantId_status_plannedFor_idx" ON "WorkAssetMaintenance"("tenantId", "status", "plannedFor");

-- CreateIndex
CREATE INDEX "WorkDowntimeEvent_tenantId_assetId_idx" ON "WorkDowntimeEvent"("tenantId", "assetId");

-- AddForeignKey
ALTER TABLE "WorkDowntimeEvent" ADD CONSTRAINT "WorkDowntimeEvent_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "WorkAsset"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkAsset" ADD CONSTRAINT "WorkAsset_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkAssetAssignment" ADD CONSTRAINT "WorkAssetAssignment_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkAssetAssignment" ADD CONSTRAINT "WorkAssetAssignment_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "WorkAsset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkAssetMaintenance" ADD CONSTRAINT "WorkAssetMaintenance_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkAssetMaintenance" ADD CONSTRAINT "WorkAssetMaintenance_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "WorkAsset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkAssetMaintenance" ADD CONSTRAINT "WorkAssetMaintenance_downtimeEventId_fkey" FOREIGN KEY ("downtimeEventId") REFERENCES "WorkDowntimeEvent"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- At most ONE open assignment per asset. Prisma cannot express a partial unique index,
-- so it is written here; the service maps its violation (P2002) to a 409.
CREATE UNIQUE INDEX "WorkAssetAssignment_one_open_per_asset" ON "WorkAssetAssignment"("assetId") WHERE "endsAt" IS NULL;
