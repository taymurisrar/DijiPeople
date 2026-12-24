-- AlterTable
ALTER TABLE "EmployeeSkill" ADD COLUMN     "proficiencyRank" INTEGER,
ADD COLUMN     "skillId" TEXT;

-- CreateTable
CREATE TABLE "SkillDefinition" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT,
    "description" TEXT,
    "isArchived" BOOLEAN NOT NULL DEFAULT false,
    "archivedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SkillDefinition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SkillProficiencyScale" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "levels" JSONB NOT NULL,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SkillProficiencyScale_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SkillMappingBatch" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "skillId" TEXT NOT NULL,
    "legacyKey" TEXT NOT NULL,
    "previous" JSONB NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reversedAt" TIMESTAMP(3),
    "reversedById" TEXT,

    CONSTRAINT "SkillMappingBatch_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SkillDefinition_tenantId_idx" ON "SkillDefinition"("tenantId");

-- CreateIndex
CREATE INDEX "SkillDefinition_tenantId_isArchived_idx" ON "SkillDefinition"("tenantId", "isArchived");

-- CreateIndex
CREATE UNIQUE INDEX "SkillDefinition_tenantId_key_key" ON "SkillDefinition"("tenantId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "SkillProficiencyScale_tenantId_key" ON "SkillProficiencyScale"("tenantId");

-- CreateIndex
CREATE INDEX "SkillMappingBatch_tenantId_idx" ON "SkillMappingBatch"("tenantId");

-- CreateIndex
CREATE INDEX "SkillMappingBatch_tenantId_skillId_idx" ON "SkillMappingBatch"("tenantId", "skillId");

-- CreateIndex
CREATE INDEX "EmployeeSkill_tenantId_skillId_idx" ON "EmployeeSkill"("tenantId", "skillId");

-- AddForeignKey
ALTER TABLE "EmployeeSkill" ADD CONSTRAINT "EmployeeSkill_skillId_fkey" FOREIGN KEY ("skillId") REFERENCES "SkillDefinition"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SkillDefinition" ADD CONSTRAINT "SkillDefinition_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SkillProficiencyScale" ADD CONSTRAINT "SkillProficiencyScale_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SkillMappingBatch" ADD CONSTRAINT "SkillMappingBatch_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SkillMappingBatch" ADD CONSTRAINT "SkillMappingBatch_skillId_fkey" FOREIGN KEY ("skillId") REFERENCES "SkillDefinition"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

