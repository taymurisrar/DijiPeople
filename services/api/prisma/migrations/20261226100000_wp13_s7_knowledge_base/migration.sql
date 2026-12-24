-- CreateEnum
CREATE TYPE "KnowledgeArticleStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "KnowledgeVersionState" AS ENUM ('DRAFT', 'PUBLISHED', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "KnowledgeLinkTarget" AS ENUM ('CATALOG_ITEM', 'REQUEST_TYPE');

-- CreateTable
CREATE TABLE "KnowledgeArticle" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "category" TEXT,
    "status" "KnowledgeArticleStatus" NOT NULL DEFAULT 'DRAFT',
    "publishedVersion" INTEGER,
    "latestVersion" INTEGER NOT NULL DEFAULT 1,
    "createdById" TEXT NOT NULL,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "KnowledgeArticle_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KnowledgeArticleVersion" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "articleId" TEXT NOT NULL,
    "versionNo" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "summary" TEXT,
    "body" TEXT NOT NULL,
    "state" "KnowledgeVersionState" NOT NULL DEFAULT 'DRAFT',
    "publishedAt" TIMESTAMP(3),
    "publishedById" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "KnowledgeArticleVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KnowledgeArticleAudience" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "articleId" TEXT NOT NULL,
    "type" "AnnouncementAudienceType" NOT NULL,
    "targetId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KnowledgeArticleAudience_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KnowledgeArticleLink" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "articleId" TEXT NOT NULL,
    "targetType" "KnowledgeLinkTarget" NOT NULL,
    "targetId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KnowledgeArticleLink_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "KnowledgeArticle_tenantId_idx" ON "KnowledgeArticle"("tenantId");

-- CreateIndex
CREATE INDEX "KnowledgeArticle_tenantId_status_idx" ON "KnowledgeArticle"("tenantId", "status");

-- CreateIndex
CREATE INDEX "KnowledgeArticleVersion_tenantId_idx" ON "KnowledgeArticleVersion"("tenantId");

-- CreateIndex
CREATE INDEX "KnowledgeArticleVersion_tenantId_state_idx" ON "KnowledgeArticleVersion"("tenantId", "state");

-- CreateIndex
CREATE UNIQUE INDEX "KnowledgeArticleVersion_articleId_versionNo_key" ON "KnowledgeArticleVersion"("articleId", "versionNo");

-- CreateIndex
CREATE INDEX "KnowledgeArticleAudience_tenantId_idx" ON "KnowledgeArticleAudience"("tenantId");

-- CreateIndex
CREATE INDEX "KnowledgeArticleAudience_articleId_idx" ON "KnowledgeArticleAudience"("articleId");

-- CreateIndex
CREATE INDEX "KnowledgeArticleAudience_tenantId_type_targetId_idx" ON "KnowledgeArticleAudience"("tenantId", "type", "targetId");

-- CreateIndex
CREATE INDEX "KnowledgeArticleLink_tenantId_idx" ON "KnowledgeArticleLink"("tenantId");

-- CreateIndex
CREATE INDEX "KnowledgeArticleLink_tenantId_targetType_targetId_idx" ON "KnowledgeArticleLink"("tenantId", "targetType", "targetId");

-- CreateIndex
CREATE UNIQUE INDEX "KnowledgeArticleLink_articleId_targetType_targetId_key" ON "KnowledgeArticleLink"("articleId", "targetType", "targetId");

-- AddForeignKey
ALTER TABLE "KnowledgeArticle" ADD CONSTRAINT "KnowledgeArticle_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KnowledgeArticleVersion" ADD CONSTRAINT "KnowledgeArticleVersion_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KnowledgeArticleVersion" ADD CONSTRAINT "KnowledgeArticleVersion_articleId_fkey" FOREIGN KEY ("articleId") REFERENCES "KnowledgeArticle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KnowledgeArticleAudience" ADD CONSTRAINT "KnowledgeArticleAudience_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KnowledgeArticleAudience" ADD CONSTRAINT "KnowledgeArticleAudience_articleId_fkey" FOREIGN KEY ("articleId") REFERENCES "KnowledgeArticle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KnowledgeArticleLink" ADD CONSTRAINT "KnowledgeArticleLink_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KnowledgeArticleLink" ADD CONSTRAINT "KnowledgeArticleLink_articleId_fkey" FOREIGN KEY ("articleId") REFERENCES "KnowledgeArticle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

