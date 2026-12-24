-- CreateEnum
CREATE TYPE "ClearanceSeparationKind" AS ENUM ('TERMINATION', 'TRANSFER');

-- CreateEnum
CREATE TYPE "ClearanceCaseStatus" AS ENUM ('OPEN', 'COMPLETE');

-- CreateEnum
CREATE TYPE "ClearanceItemKind" AS ENUM ('ASSET', 'ACCESS');

-- CreateTable
CREATE TABLE "ClearanceCase" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "kind" "ClearanceSeparationKind" NOT NULL,
    "effectiveOn" DATE NOT NULL,
    "separationKey" TEXT NOT NULL,
    "status" "ClearanceCaseStatus" NOT NULL DEFAULT 'OPEN',
    "openedById" TEXT NOT NULL,
    "completedAt" TIMESTAMP(3),
    "completedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClearanceCase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClearanceItem" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "kind" "ClearanceItemKind" NOT NULL,
    "sourceId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClearanceItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClearanceException" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "waivedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClearanceException_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ClearanceCase_tenantId_idx" ON "ClearanceCase"("tenantId");

-- CreateIndex
CREATE INDEX "ClearanceCase_tenantId_status_idx" ON "ClearanceCase"("tenantId", "status");

-- CreateIndex
CREATE INDEX "ClearanceCase_tenantId_employeeId_idx" ON "ClearanceCase"("tenantId", "employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "ClearanceCase_tenantId_employeeId_separationKey_key" ON "ClearanceCase"("tenantId", "employeeId", "separationKey");

-- CreateIndex
CREATE INDEX "ClearanceItem_tenantId_idx" ON "ClearanceItem"("tenantId");

-- CreateIndex
CREATE INDEX "ClearanceItem_caseId_idx" ON "ClearanceItem"("caseId");

-- CreateIndex
CREATE UNIQUE INDEX "ClearanceItem_caseId_kind_sourceId_key" ON "ClearanceItem"("caseId", "kind", "sourceId");

-- CreateIndex
CREATE UNIQUE INDEX "ClearanceException_itemId_key" ON "ClearanceException"("itemId");

-- CreateIndex
CREATE INDEX "ClearanceException_tenantId_idx" ON "ClearanceException"("tenantId");

-- AddForeignKey
ALTER TABLE "ClearanceCase" ADD CONSTRAINT "ClearanceCase_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClearanceItem" ADD CONSTRAINT "ClearanceItem_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClearanceItem" ADD CONSTRAINT "ClearanceItem_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "ClearanceCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClearanceException" ADD CONSTRAINT "ClearanceException_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClearanceException" ADD CONSTRAINT "ClearanceException_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "ClearanceItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

