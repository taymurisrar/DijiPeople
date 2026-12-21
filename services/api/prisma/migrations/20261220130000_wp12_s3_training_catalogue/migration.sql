-- CreateEnum
CREATE TYPE "TrainingVersionStatus" AS ENUM ('DRAFT', 'PUBLISHED');

-- CreateEnum
CREATE TYPE "TrainingContentKind" AS ENUM ('DOCUMENT', 'VIDEO_LINK', 'EXTERNAL_LINK');

-- CreateTable
CREATE TABLE "TrainingCourse" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "category" TEXT,
    "isArchived" BOOLEAN NOT NULL DEFAULT false,
    "archivedAt" TIMESTAMP(3),
    "publishedVersionId" TEXT,
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TrainingCourse_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TrainingCourseVersion" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "versionNumber" INTEGER NOT NULL,
    "status" "TrainingVersionStatus" NOT NULL DEFAULT 'DRAFT',
    "title" TEXT NOT NULL,
    "summary" TEXT,
    "durationMinutes" INTEGER,
    "audienceRoleKeys" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "audienceLevelIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "audienceTeamIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "audienceLocationIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "publishedAt" TIMESTAMP(3),
    "publishedById" TEXT,
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TrainingCourseVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TrainingContentItem" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "kind" "TrainingContentKind" NOT NULL,
    "title" TEXT NOT NULL,
    "documentId" TEXT,
    "url" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TrainingContentItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TrainingVersionSkill" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "skillId" TEXT NOT NULL,
    "targetRank" INTEGER NOT NULL,

    CONSTRAINT "TrainingVersionSkill_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TrainingCourse_publishedVersionId_key" ON "TrainingCourse"("publishedVersionId");

-- CreateIndex
CREATE INDEX "TrainingCourse_tenantId_idx" ON "TrainingCourse"("tenantId");

-- CreateIndex
CREATE INDEX "TrainingCourse_tenantId_isArchived_idx" ON "TrainingCourse"("tenantId", "isArchived");

-- CreateIndex
CREATE UNIQUE INDEX "TrainingCourse_tenantId_key_key" ON "TrainingCourse"("tenantId", "key");

-- CreateIndex
CREATE INDEX "TrainingCourseVersion_tenantId_idx" ON "TrainingCourseVersion"("tenantId");

-- CreateIndex
CREATE INDEX "TrainingCourseVersion_tenantId_courseId_idx" ON "TrainingCourseVersion"("tenantId", "courseId");

-- CreateIndex
CREATE UNIQUE INDEX "TrainingCourseVersion_courseId_versionNumber_key" ON "TrainingCourseVersion"("courseId", "versionNumber");

-- CreateIndex
CREATE INDEX "TrainingContentItem_tenantId_idx" ON "TrainingContentItem"("tenantId");

-- CreateIndex
CREATE INDEX "TrainingContentItem_tenantId_versionId_idx" ON "TrainingContentItem"("tenantId", "versionId");

-- CreateIndex
CREATE INDEX "TrainingContentItem_tenantId_documentId_idx" ON "TrainingContentItem"("tenantId", "documentId");

-- CreateIndex
CREATE UNIQUE INDEX "TrainingContentItem_versionId_position_key" ON "TrainingContentItem"("versionId", "position");

-- CreateIndex
CREATE INDEX "TrainingVersionSkill_tenantId_idx" ON "TrainingVersionSkill"("tenantId");

-- CreateIndex
CREATE INDEX "TrainingVersionSkill_tenantId_skillId_idx" ON "TrainingVersionSkill"("tenantId", "skillId");

-- CreateIndex
CREATE UNIQUE INDEX "TrainingVersionSkill_versionId_skillId_key" ON "TrainingVersionSkill"("versionId", "skillId");

-- AddForeignKey
ALTER TABLE "TrainingCourse" ADD CONSTRAINT "TrainingCourse_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrainingCourse" ADD CONSTRAINT "TrainingCourse_publishedVersionId_fkey" FOREIGN KEY ("publishedVersionId") REFERENCES "TrainingCourseVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrainingCourseVersion" ADD CONSTRAINT "TrainingCourseVersion_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrainingCourseVersion" ADD CONSTRAINT "TrainingCourseVersion_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "TrainingCourse"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrainingContentItem" ADD CONSTRAINT "TrainingContentItem_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrainingContentItem" ADD CONSTRAINT "TrainingContentItem_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "TrainingCourseVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrainingContentItem" ADD CONSTRAINT "TrainingContentItem_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrainingVersionSkill" ADD CONSTRAINT "TrainingVersionSkill_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrainingVersionSkill" ADD CONSTRAINT "TrainingVersionSkill_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "TrainingCourseVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrainingVersionSkill" ADD CONSTRAINT "TrainingVersionSkill_skillId_fkey" FOREIGN KEY ("skillId") REFERENCES "SkillDefinition"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

