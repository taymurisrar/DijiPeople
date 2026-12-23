-- CreateTable
CREATE TABLE "KpiEligibilityRule" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "definitionId" TEXT NOT NULL,
    "levelIds" TEXT[],
    "teamIds" TEXT[],
    "workProfileIds" TEXT[],
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "KpiEligibilityRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KpiAssignment" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "definitionId" TEXT NOT NULL,
    "definitionVersionId" TEXT NOT NULL,
    "weight" DECIMAL(5,2) NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "effectiveTo" DATE,
    "cancelledAt" TIMESTAMP(3),
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "KpiAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KpiTarget" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "assignmentId" TEXT NOT NULL,
    "thresholdValue" DECIMAL(18,4),
    "targetValue" DECIMAL(18,4) NOT NULL,
    "stretchValue" DECIMAL(18,4),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KpiTarget_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "KpiEligibilityRule_definitionId_key" ON "KpiEligibilityRule"("definitionId");

-- CreateIndex
CREATE INDEX "KpiEligibilityRule_tenantId_idx" ON "KpiEligibilityRule"("tenantId");

-- CreateIndex
CREATE INDEX "KpiAssignment_tenantId_employeeId_effectiveFrom_idx" ON "KpiAssignment"("tenantId", "employeeId", "effectiveFrom");

-- CreateIndex
CREATE INDEX "KpiAssignment_tenantId_definitionId_idx" ON "KpiAssignment"("tenantId", "definitionId");

-- CreateIndex
CREATE INDEX "KpiAssignment_employeeId_definitionId_effectiveFrom_idx" ON "KpiAssignment"("employeeId", "definitionId", "effectiveFrom");

-- CreateIndex
CREATE UNIQUE INDEX "KpiTarget_assignmentId_key" ON "KpiTarget"("assignmentId");

-- CreateIndex
CREATE INDEX "KpiTarget_tenantId_idx" ON "KpiTarget"("tenantId");

-- AddForeignKey
ALTER TABLE "KpiEligibilityRule" ADD CONSTRAINT "KpiEligibilityRule_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KpiEligibilityRule" ADD CONSTRAINT "KpiEligibilityRule_definitionId_fkey" FOREIGN KEY ("definitionId") REFERENCES "KpiDefinition"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KpiAssignment" ADD CONSTRAINT "KpiAssignment_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KpiAssignment" ADD CONSTRAINT "KpiAssignment_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KpiAssignment" ADD CONSTRAINT "KpiAssignment_definitionId_fkey" FOREIGN KEY ("definitionId") REFERENCES "KpiDefinition"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KpiAssignment" ADD CONSTRAINT "KpiAssignment_definitionVersionId_fkey" FOREIGN KEY ("definitionVersionId") REFERENCES "KpiDefinitionVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KpiTarget" ADD CONSTRAINT "KpiTarget_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KpiTarget" ADD CONSTRAINT "KpiTarget_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES "KpiAssignment"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- A weight is a percentage of the scorecard and a window never runs backwards; the service
-- enforces both, and the database refuses what a later code path might forget.
ALTER TABLE "KpiAssignment" ADD CONSTRAINT "KpiAssignment_weight_range" CHECK ("weight" > 0 AND "weight" <= 100);
ALTER TABLE "KpiAssignment" ADD CONSTRAINT "KpiAssignment_window_order" CHECK ("effectiveTo" IS NULL OR "effectiveTo" >= "effectiveFrom");
