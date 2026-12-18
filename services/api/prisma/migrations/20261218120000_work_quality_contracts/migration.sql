-- CreateEnum
CREATE TYPE "WorkQualityVersionStatus" AS ENUM ('DRAFT', 'PUBLISHED');

-- CreateEnum
CREATE TYPE "WorkQualityReviewStatus" AS ENUM ('PENDING', 'REVIEWED', 'WAIVED');

-- CreateEnum
CREATE TYPE "WorkQualityOutcome" AS ENUM ('ACCEPTED', 'REWORK', 'DEFECT');

-- CreateTable
CREATE TABLE "WorkQualityRubric" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkQualityRubric_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkQualityRubricVersion" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "rubricId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "WorkQualityVersionStatus" NOT NULL DEFAULT 'DRAFT',
    "definition" JSONB NOT NULL,
    "checksum" TEXT,
    "publishedAt" TIMESTAMP(3),
    "publishedById" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkQualityRubricVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkQualityDefectCategory" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkQualityDefectCategory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkQualitySamplingPlan" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "rubricId" TEXT NOT NULL,
    "workTypeKey" TEXT,
    "teamId" TEXT,
    "queueId" TEXT,
    "ratePercent" INTEGER NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkQualitySamplingPlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkQualityReview" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workItemId" TEXT NOT NULL,
    "planId" TEXT,
    "rubricVersionId" TEXT NOT NULL,
    "subjectEmployeeId" TEXT,
    "status" "WorkQualityReviewStatus" NOT NULL DEFAULT 'PENDING',
    "outcome" "WorkQualityOutcome",
    "defectCategoryKey" TEXT,
    "results" JSONB,
    "note" TEXT,
    "waivedReason" TEXT,
    "sampledById" TEXT,
    "reviewerUserId" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkQualityReview_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WorkQualityRubric_tenantId_isActive_idx" ON "WorkQualityRubric"("tenantId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "WorkQualityRubric_tenantId_key_key" ON "WorkQualityRubric"("tenantId", "key");

-- CreateIndex
CREATE INDEX "WorkQualityRubricVersion_tenantId_rubricId_status_idx" ON "WorkQualityRubricVersion"("tenantId", "rubricId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "WorkQualityRubricVersion_rubricId_version_key" ON "WorkQualityRubricVersion"("rubricId", "version");

-- CreateIndex
CREATE INDEX "WorkQualityDefectCategory_tenantId_isActive_idx" ON "WorkQualityDefectCategory"("tenantId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "WorkQualityDefectCategory_tenantId_key_key" ON "WorkQualityDefectCategory"("tenantId", "key");

-- CreateIndex
CREATE INDEX "WorkQualitySamplingPlan_tenantId_isActive_idx" ON "WorkQualitySamplingPlan"("tenantId", "isActive");

-- CreateIndex
CREATE INDEX "WorkQualitySamplingPlan_tenantId_rubricId_idx" ON "WorkQualitySamplingPlan"("tenantId", "rubricId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkQualitySamplingPlan_tenantId_key_key" ON "WorkQualitySamplingPlan"("tenantId", "key");

-- CreateIndex
CREATE INDEX "WorkQualityReview_tenantId_status_createdAt_idx" ON "WorkQualityReview"("tenantId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "WorkQualityReview_tenantId_workItemId_idx" ON "WorkQualityReview"("tenantId", "workItemId");

-- CreateIndex
CREATE INDEX "WorkQualityReview_tenantId_subjectEmployeeId_status_idx" ON "WorkQualityReview"("tenantId", "subjectEmployeeId", "status");

-- CreateIndex
CREATE INDEX "WorkQualityReview_tenantId_planId_status_idx" ON "WorkQualityReview"("tenantId", "planId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "WorkQualityReview_tenantId_planId_workItemId_key" ON "WorkQualityReview"("tenantId", "planId", "workItemId");

-- AddForeignKey
ALTER TABLE "WorkQualityRubric" ADD CONSTRAINT "WorkQualityRubric_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkQualityRubricVersion" ADD CONSTRAINT "WorkQualityRubricVersion_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkQualityRubricVersion" ADD CONSTRAINT "WorkQualityRubricVersion_rubricId_fkey" FOREIGN KEY ("rubricId") REFERENCES "WorkQualityRubric"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkQualityDefectCategory" ADD CONSTRAINT "WorkQualityDefectCategory_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkQualitySamplingPlan" ADD CONSTRAINT "WorkQualitySamplingPlan_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkQualitySamplingPlan" ADD CONSTRAINT "WorkQualitySamplingPlan_rubricId_fkey" FOREIGN KEY ("rubricId") REFERENCES "WorkQualityRubric"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkQualityReview" ADD CONSTRAINT "WorkQualityReview_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkQualityReview" ADD CONSTRAINT "WorkQualityReview_workItemId_fkey" FOREIGN KEY ("workItemId") REFERENCES "WorkItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkQualityReview" ADD CONSTRAINT "WorkQualityReview_planId_fkey" FOREIGN KEY ("planId") REFERENCES "WorkQualitySamplingPlan"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkQualityReview" ADD CONSTRAINT "WorkQualityReview_rubricVersionId_fkey" FOREIGN KEY ("rubricVersionId") REFERENCES "WorkQualityRubricVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

