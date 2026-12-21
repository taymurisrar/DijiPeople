-- CreateEnum
CREATE TYPE "HiringRequisitionStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "HiringRequisitionAction" AS ENUM ('SUBMITTED', 'APPROVED', 'APPROVED_WITH_EXCEPTION', 'REJECTED', 'CANCELLED', 'OPENING_CREATED');

-- AlterTable
ALTER TABLE "JobOpening" ADD COLUMN     "requisitionId" TEXT;

-- CreateTable
CREATE TABLE "HeadcountBudget" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "departmentId" TEXT NOT NULL,
    "periodStart" DATE NOT NULL,
    "periodEnd" DATE NOT NULL,
    "approvedHeadcount" INTEGER NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HeadcountBudget_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HiringRequisition" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "positionTitle" TEXT NOT NULL,
    "headcount" INTEGER NOT NULL,
    "departmentId" TEXT NOT NULL,
    "businessUnitId" TEXT,
    "site" TEXT,
    "neededBy" DATE NOT NULL,
    "budgetBandMin" DECIMAL(14,2),
    "budgetBandMax" DECIMAL(14,2),
    "currencyCode" TEXT,
    "justification" TEXT NOT NULL,
    "hiringManagerEmployeeId" TEXT NOT NULL,
    "requestedById" TEXT NOT NULL,
    "status" "HiringRequisitionStatus" NOT NULL DEFAULT 'DRAFT',
    "approvalVersion" INTEGER NOT NULL DEFAULT 0,
    "submittedAt" TIMESTAMP(3),
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "budgetId" TEXT,
    "exceptionRequested" BOOLEAN NOT NULL DEFAULT false,
    "exceptionNote" TEXT,
    "exceptionApproved" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HiringRequisition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HiringRequisitionEvent" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "requisitionId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "action" "HiringRequisitionAction" NOT NULL,
    "actorUserId" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HiringRequisitionEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "HeadcountBudget_tenantId_idx" ON "HeadcountBudget"("tenantId");

-- CreateIndex
CREATE INDEX "HeadcountBudget_tenantId_departmentId_idx" ON "HeadcountBudget"("tenantId", "departmentId");

-- CreateIndex
CREATE UNIQUE INDEX "HeadcountBudget_tenantId_departmentId_periodStart_key" ON "HeadcountBudget"("tenantId", "departmentId", "periodStart");

-- CreateIndex
CREATE INDEX "HiringRequisition_tenantId_idx" ON "HiringRequisition"("tenantId");

-- CreateIndex
CREATE INDEX "HiringRequisition_tenantId_status_idx" ON "HiringRequisition"("tenantId", "status");

-- CreateIndex
CREATE INDEX "HiringRequisition_tenantId_departmentId_idx" ON "HiringRequisition"("tenantId", "departmentId");

-- CreateIndex
CREATE INDEX "HiringRequisition_tenantId_hiringManagerEmployeeId_idx" ON "HiringRequisition"("tenantId", "hiringManagerEmployeeId");

-- CreateIndex
CREATE INDEX "HiringRequisition_budgetId_idx" ON "HiringRequisition"("budgetId");

-- CreateIndex
CREATE INDEX "HiringRequisitionEvent_tenantId_idx" ON "HiringRequisitionEvent"("tenantId");

-- CreateIndex
CREATE INDEX "HiringRequisitionEvent_requisitionId_version_idx" ON "HiringRequisitionEvent"("requisitionId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "JobOpening_requisitionId_key" ON "JobOpening"("requisitionId");

-- AddForeignKey
ALTER TABLE "JobOpening" ADD CONSTRAINT "JobOpening_requisitionId_fkey" FOREIGN KEY ("requisitionId") REFERENCES "HiringRequisition"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HeadcountBudget" ADD CONSTRAINT "HeadcountBudget_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HeadcountBudget" ADD CONSTRAINT "HeadcountBudget_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HiringRequisition" ADD CONSTRAINT "HiringRequisition_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HiringRequisition" ADD CONSTRAINT "HiringRequisition_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HiringRequisition" ADD CONSTRAINT "HiringRequisition_businessUnitId_fkey" FOREIGN KEY ("businessUnitId") REFERENCES "BusinessUnit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HiringRequisition" ADD CONSTRAINT "HiringRequisition_hiringManagerEmployeeId_fkey" FOREIGN KEY ("hiringManagerEmployeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HiringRequisition" ADD CONSTRAINT "HiringRequisition_budgetId_fkey" FOREIGN KEY ("budgetId") REFERENCES "HeadcountBudget"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HiringRequisitionEvent" ADD CONSTRAINT "HiringRequisitionEvent_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HiringRequisitionEvent" ADD CONSTRAINT "HiringRequisitionEvent_requisitionId_fkey" FOREIGN KEY ("requisitionId") REFERENCES "HiringRequisition"("id") ON DELETE CASCADE ON UPDATE CASCADE;

