-- CreateEnum
CREATE TYPE "SkillRequirementTarget" AS ENUM ('EMPLOYEE_LEVEL', 'JOB_TITLE', 'WORK_PROFILE');

-- CreateTable
CREATE TABLE "SkillRequirement" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "skillId" TEXT NOT NULL,
    "targetType" "SkillRequirementTarget" NOT NULL,
    "targetId" TEXT NOT NULL,
    "minRank" INTEGER NOT NULL,
    "isMandatory" BOOLEAN NOT NULL DEFAULT true,
    "graceDays" INTEGER NOT NULL DEFAULT 0,
    "isArchived" BOOLEAN NOT NULL DEFAULT false,
    "archivedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SkillRequirement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SkillRequirement_tenantId_idx" ON "SkillRequirement"("tenantId");

-- CreateIndex
CREATE INDEX "SkillRequirement_tenantId_targetType_targetId_idx" ON "SkillRequirement"("tenantId", "targetType", "targetId");

-- CreateIndex
CREATE UNIQUE INDEX "SkillRequirement_tenantId_skillId_targetType_targetId_key" ON "SkillRequirement"("tenantId", "skillId", "targetType", "targetId");

-- AddForeignKey
ALTER TABLE "SkillRequirement" ADD CONSTRAINT "SkillRequirement_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SkillRequirement" ADD CONSTRAINT "SkillRequirement_skillId_fkey" FOREIGN KEY ("skillId") REFERENCES "SkillDefinition"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

