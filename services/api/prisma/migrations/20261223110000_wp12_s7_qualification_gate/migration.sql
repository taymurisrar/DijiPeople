
-- CreateEnum
CREATE TYPE "QualificationSubjectKind" AS ENUM ('CERTIFICATION_TYPE', 'TRAINING_COURSE');

-- CreateTable
CREATE TABLE "QualificationRequirement" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "queueId" TEXT NOT NULL,
    "subjectKind" "QualificationSubjectKind" NOT NULL,
    "subjectId" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "QualificationRequirement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "QualificationRequirement_tenantId_idx" ON "QualificationRequirement"("tenantId");

-- CreateIndex
CREATE INDEX "QualificationRequirement_tenantId_queueId_isActive_idx" ON "QualificationRequirement"("tenantId", "queueId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "QualificationRequirement_queueId_subjectKind_subjectId_key" ON "QualificationRequirement"("queueId", "subjectKind", "subjectId");

-- AddForeignKey
ALTER TABLE "QualificationRequirement" ADD CONSTRAINT "QualificationRequirement_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QualificationRequirement" ADD CONSTRAINT "QualificationRequirement_queueId_fkey" FOREIGN KEY ("queueId") REFERENCES "WorkQueue"("id") ON DELETE CASCADE ON UPDATE CASCADE;

