-- CreateEnum
CREATE TYPE "SkillProficiency" AS ENUM ('BEGINNER', 'INTERMEDIATE', 'ADVANCED', 'EXPERT');

-- CreateEnum
CREATE TYPE "SkillVerificationStatus" AS ENUM ('UNVERIFIED', 'VERIFIED', 'REVOKED');

-- CreateEnum
CREATE TYPE "RetainerPeriod" AS ENUM ('MONTHLY', 'QUARTERLY', 'ANNUAL', 'EVERY_N_MONTHS');

-- CreateEnum
CREATE TYPE "RetainerCarryOver" AS ENUM ('NONE', 'UNUSED_HOURS_ONE_PERIOD');

-- CreateTable
CREATE TABLE "EmployeeSkill" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "skill" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "proficiency" "SkillProficiency" NOT NULL,
    "verificationStatus" "SkillVerificationStatus" NOT NULL DEFAULT 'UNVERIFIED',
    "verifiedAt" TIMESTAMP(3),
    "verifiedById" TEXT,
    "effectiveFrom" DATE NOT NULL,
    "effectiveTo" DATE,
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmployeeSkill_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProjectRetainer" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "period" "RetainerPeriod" NOT NULL,
    "intervalMonths" INTEGER NOT NULL,
    "anchorDate" DATE NOT NULL,
    "allocatedMinutes" INTEGER,
    "allocatedValue" DECIMAL(14,2),
    "currency" TEXT,
    "carryOver" "RetainerCarryOver" NOT NULL DEFAULT 'NONE',
    "effectiveFrom" DATE NOT NULL,
    "effectiveTo" DATE,
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProjectRetainer_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "EmployeeSkill_tenantId_idx" ON "EmployeeSkill"("tenantId");

-- CreateIndex
CREATE INDEX "EmployeeSkill_tenantId_employeeId_idx" ON "EmployeeSkill"("tenantId", "employeeId");

-- CreateIndex
CREATE INDEX "EmployeeSkill_tenantId_skill_idx" ON "EmployeeSkill"("tenantId", "skill");

-- CreateIndex
CREATE UNIQUE INDEX "EmployeeSkill_tenantId_employeeId_skill_effectiveFrom_key" ON "EmployeeSkill"("tenantId", "employeeId", "skill", "effectiveFrom");

-- CreateIndex
CREATE INDEX "ProjectRetainer_tenantId_idx" ON "ProjectRetainer"("tenantId");

-- CreateIndex
CREATE INDEX "ProjectRetainer_tenantId_projectId_idx" ON "ProjectRetainer"("tenantId", "projectId");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectRetainer_tenantId_projectId_effectiveFrom_key" ON "ProjectRetainer"("tenantId", "projectId", "effectiveFrom");

-- AddForeignKey
ALTER TABLE "EmployeeSkill" ADD CONSTRAINT "EmployeeSkill_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeSkill" ADD CONSTRAINT "EmployeeSkill_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectRetainer" ADD CONSTRAINT "ProjectRetainer_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectRetainer" ADD CONSTRAINT "ProjectRetainer_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

