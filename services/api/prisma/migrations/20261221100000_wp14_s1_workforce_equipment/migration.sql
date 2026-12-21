-- CreateEnum
CREATE TYPE "WorkAssetKind" AS ENUM ('OPERATIONAL_EQUIPMENT', 'LAPTOP', 'MOBILE_DEVICE', 'PERIPHERAL', 'VEHICLE', 'TOOL', 'UNIFORM_PPE', 'ACCESS_CARD', 'OTHER');

-- CreateEnum
CREATE TYPE "WorkAssetCondition" AS ENUM ('NEW', 'GOOD', 'FAIR', 'POOR', 'DAMAGED');

-- CreateEnum
CREATE TYPE "WorkAssetAssignmentEnd" AS ENUM ('RETURNED', 'TRANSFERRED', 'RETIRED', 'ENDED');

-- AlterTable
ALTER TABLE "WorkAsset" ADD COLUMN     "condition" "WorkAssetCondition",
ADD COLUMN     "currencyCode" TEXT,
ADD COLUMN     "kind" "WorkAssetKind",
ADD COLUMN     "purchaseCost" DECIMAL(14,2),
ADD COLUMN     "purchaseDate" TIMESTAMP(3),
ADD COLUMN     "serialNumber" TEXT,
ADD COLUMN     "supplier" TEXT,
ADD COLUMN     "warrantyExpiresOn" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "WorkAssetAssignment" ADD COLUMN     "acknowledgedAt" TIMESTAMP(3),
ADD COLUMN     "acknowledgedById" TEXT,
ADD COLUMN     "endReason" "WorkAssetAssignmentEnd",
ADD COLUMN     "issuedCondition" "WorkAssetCondition",
ADD COLUMN     "returnNote" TEXT,
ADD COLUMN     "returnRequestNote" TEXT,
ADD COLUMN     "returnRequestedAt" TIMESTAMP(3),
ADD COLUMN     "returnRequestedById" TEXT,
ADD COLUMN     "returnedCondition" "WorkAssetCondition",
ADD COLUMN     "transferFromId" TEXT;

-- CreateIndex
CREATE INDEX "WorkAsset_tenantId_kind_idx" ON "WorkAsset"("tenantId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "WorkAsset_tenantId_serialNumber_key" ON "WorkAsset"("tenantId", "serialNumber");

-- CreateIndex
CREATE INDEX "WorkAssetAssignment_transferFromId_idx" ON "WorkAssetAssignment"("transferFromId");

-- AddForeignKey
ALTER TABLE "WorkAssetAssignment" ADD CONSTRAINT "WorkAssetAssignment_transferFromId_fkey" FOREIGN KEY ("transferFromId") REFERENCES "WorkAssetAssignment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

