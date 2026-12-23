-- CreateEnum
CREATE TYPE "CompetencyTargetType" AS ENUM ('EMPLOYEE_LEVEL', 'WORK_PROFILE');

-- CreateTable
CREATE TABLE "Competency" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "skillId" TEXT,
    "currentVersion" INTEGER NOT NULL DEFAULT 1,
    "isArchived" BOOLEAN NOT NULL DEFAULT false,
    "archivedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Competency_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CompetencyLevel" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "competencyId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "rank" INTEGER NOT NULL,
    "label" TEXT NOT NULL,
    "descriptor" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CompetencyLevel_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RoleCompetencyProfile" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "competencyId" TEXT NOT NULL,
    "targetType" "CompetencyTargetType" NOT NULL,
    "targetId" TEXT NOT NULL,
    "requiredRank" INTEGER NOT NULL,
    "isArchived" BOOLEAN NOT NULL DEFAULT false,
    "archivedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RoleCompetencyProfile_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Competency_tenantId_idx" ON "Competency"("tenantId");

-- CreateIndex
CREATE INDEX "Competency_tenantId_isArchived_idx" ON "Competency"("tenantId", "isArchived");

-- CreateIndex
CREATE INDEX "Competency_tenantId_skillId_idx" ON "Competency"("tenantId", "skillId");

-- CreateIndex
CREATE UNIQUE INDEX "Competency_tenantId_key_key" ON "Competency"("tenantId", "key");

-- CreateIndex
CREATE INDEX "CompetencyLevel_tenantId_idx" ON "CompetencyLevel"("tenantId");

-- CreateIndex
CREATE INDEX "CompetencyLevel_tenantId_competencyId_idx" ON "CompetencyLevel"("tenantId", "competencyId");

-- CreateIndex
CREATE UNIQUE INDEX "CompetencyLevel_competencyId_version_rank_key" ON "CompetencyLevel"("competencyId", "version", "rank");

-- CreateIndex
CREATE INDEX "RoleCompetencyProfile_tenantId_idx" ON "RoleCompetencyProfile"("tenantId");

-- CreateIndex
CREATE INDEX "RoleCompetencyProfile_tenantId_targetType_targetId_idx" ON "RoleCompetencyProfile"("tenantId", "targetType", "targetId");

-- CreateIndex
CREATE UNIQUE INDEX "RoleCompetencyProfile_tenantId_competencyId_targetType_targ_key" ON "RoleCompetencyProfile"("tenantId", "competencyId", "targetType", "targetId");

-- AddForeignKey
ALTER TABLE "Competency" ADD CONSTRAINT "Competency_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Competency" ADD CONSTRAINT "Competency_skillId_fkey" FOREIGN KEY ("skillId") REFERENCES "SkillDefinition"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompetencyLevel" ADD CONSTRAINT "CompetencyLevel_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompetencyLevel" ADD CONSTRAINT "CompetencyLevel_competencyId_fkey" FOREIGN KEY ("competencyId") REFERENCES "Competency"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoleCompetencyProfile" ADD CONSTRAINT "RoleCompetencyProfile_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoleCompetencyProfile" ADD CONSTRAINT "RoleCompetencyProfile_competencyId_fkey" FOREIGN KEY ("competencyId") REFERENCES "Competency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

