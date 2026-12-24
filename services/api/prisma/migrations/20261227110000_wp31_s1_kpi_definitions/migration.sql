-- CreateEnum
CREATE TYPE "KpiSensitivity" AS ENUM ('STANDARD', 'FINANCIAL');

-- CreateEnum
CREATE TYPE "KpiSourceKind" AS ENUM ('METRIC_FORMULA', 'MANUAL_ENTRY');

-- CreateEnum
CREATE TYPE "KpiUnit" AS ENUM ('NUMBER', 'PERCENT', 'COUNT', 'MINUTES', 'CURRENCY');

-- CreateEnum
CREATE TYPE "KpiAggregation" AS ENUM ('SUM', 'AVERAGE', 'MIN', 'MAX', 'LATEST');

-- CreateEnum
CREATE TYPE "KpiDirection" AS ENUM ('HIGHER_IS_BETTER', 'LOWER_IS_BETTER', 'NEUTRAL');

-- CreateEnum
CREATE TYPE "KpiFrequency" AS ENUM ('DAILY', 'WEEKLY', 'MONTHLY', 'QUARTERLY', 'ANNUAL');

-- CreateEnum
CREATE TYPE "KpiVersionStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'RETIRED');

-- CreateTable
CREATE TABLE "KpiDefinition" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "sensitivity" "KpiSensitivity" NOT NULL DEFAULT 'STANDARD',
    "isArchived" BOOLEAN NOT NULL DEFAULT false,
    "archivedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "KpiDefinition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KpiDefinitionVersion" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "definitionId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "KpiVersionStatus" NOT NULL DEFAULT 'DRAFT',
    "sourceKind" "KpiSourceKind" NOT NULL DEFAULT 'METRIC_FORMULA',
    "expression" TEXT,
    "ast" JSONB,
    "metricKeys" TEXT[],
    "unit" "KpiUnit" NOT NULL DEFAULT 'NUMBER',
    "aggregation" "KpiAggregation" NOT NULL DEFAULT 'AVERAGE',
    "direction" "KpiDirection" NOT NULL DEFAULT 'NEUTRAL',
    "frequency" "KpiFrequency" NOT NULL DEFAULT 'MONTHLY',
    "effectiveFrom" DATE,
    "effectiveTo" DATE,
    "minSampleSize" INTEGER,
    "evidenceNote" TEXT,
    "publishedAt" TIMESTAMP(3),
    "publishedById" TEXT,
    "retiredAt" TIMESTAMP(3),
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "KpiDefinitionVersion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "KpiDefinition_tenantId_idx" ON "KpiDefinition"("tenantId");

-- CreateIndex
CREATE INDEX "KpiDefinition_tenantId_isArchived_idx" ON "KpiDefinition"("tenantId", "isArchived");

-- CreateIndex
CREATE UNIQUE INDEX "KpiDefinition_tenantId_key_key" ON "KpiDefinition"("tenantId", "key");

-- CreateIndex
CREATE INDEX "KpiDefinitionVersion_tenantId_idx" ON "KpiDefinitionVersion"("tenantId");

-- CreateIndex
CREATE INDEX "KpiDefinitionVersion_tenantId_definitionId_idx" ON "KpiDefinitionVersion"("tenantId", "definitionId");

-- CreateIndex
CREATE INDEX "KpiDefinitionVersion_tenantId_status_idx" ON "KpiDefinitionVersion"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "KpiDefinitionVersion_definitionId_version_key" ON "KpiDefinitionVersion"("definitionId", "version");

-- AddForeignKey
ALTER TABLE "KpiDefinition" ADD CONSTRAINT "KpiDefinition_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KpiDefinitionVersion" ADD CONSTRAINT "KpiDefinitionVersion_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KpiDefinitionVersion" ADD CONSTRAINT "KpiDefinitionVersion_definitionId_fkey" FOREIGN KEY ("definitionId") REFERENCES "KpiDefinition"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
