-- AlterEnum
ALTER TYPE "KpiSourceKind" ADD VALUE 'MEASUREMENT_SOURCE';

-- CreateEnum
CREATE TYPE "KpiEvidenceRequirement" AS ENUM ('VERIFIED_ONLY', 'RECORDED_OR_VERIFIED');

-- CreateEnum
CREATE TYPE "KpiComplexityMode" AS ENUM ('NONE', 'WORK_TYPE_WEIGHTS');

-- CreateEnum
CREATE TYPE "KpiContextNormalization" AS ENUM ('NONE', 'PER_CAPACITY_HOUR');

-- CreateTable
CREATE TABLE "KpiSourceBinding" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "definitionVersionId" TEXT NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "evidenceRequirement" "KpiEvidenceRequirement" NOT NULL DEFAULT 'VERIFIED_ONLY',
    "minSampleSize" INTEGER NOT NULL,
    "complexityMode" "KpiComplexityMode" NOT NULL DEFAULT 'NONE',
    "complexityWeights" JSONB,
    "contextNormalization" "KpiContextNormalization" NOT NULL DEFAULT 'NONE',
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "KpiSourceBinding_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "KpiSourceBinding_definitionVersionId_key" ON "KpiSourceBinding"("definitionVersionId");

-- CreateIndex
CREATE INDEX "KpiSourceBinding_tenantId_idx" ON "KpiSourceBinding"("tenantId");

-- CreateIndex
CREATE INDEX "KpiSourceBinding_tenantId_sourceKey_idx" ON "KpiSourceBinding"("tenantId", "sourceKey");

-- AddForeignKey
ALTER TABLE "KpiSourceBinding" ADD CONSTRAINT "KpiSourceBinding_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KpiSourceBinding" ADD CONSTRAINT "KpiSourceBinding_definitionVersionId_fkey" FOREIGN KEY ("definitionVersionId") REFERENCES "KpiDefinitionVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A threshold of fewer than one observation would turn "no evidence" into a figure; weights apply
-- only when the mode asks for them. The service enforces both and the database refuses a later
-- code path that forgets.
ALTER TABLE "KpiSourceBinding" ADD CONSTRAINT "KpiSourceBinding_sample_range" CHECK ("minSampleSize" >= 1 AND "minSampleSize" <= 100000);
ALTER TABLE "KpiSourceBinding" ADD CONSTRAINT "KpiSourceBinding_weights_mode" CHECK (("complexityMode" = 'NONE' AND "complexityWeights" IS NULL) OR ("complexityMode" = 'WORK_TYPE_WEIGHTS' AND "complexityWeights" IS NOT NULL));
