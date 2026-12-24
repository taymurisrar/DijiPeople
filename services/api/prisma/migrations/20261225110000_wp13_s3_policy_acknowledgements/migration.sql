-- CreateEnum
CREATE TYPE "PolicyCampaignStatus" AS ENUM ('ACTIVE', 'CLOSED', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "PolicyAcknowledgementMethod" AS ENUM ('TYPED', 'DRAWN');

-- CreateTable
CREATE TABLE "PolicyAcknowledgementCampaign" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "policyId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "policyVersion" INTEGER NOT NULL,
    "policyName" TEXT NOT NULL,
    "policyData" JSONB NOT NULL,
    "contentHash" TEXT NOT NULL,
    "status" "PolicyCampaignStatus" NOT NULL DEFAULT 'ACTIVE',
    "dueOn" TIMESTAMP(3),
    "previousCampaignId" TEXT,
    "launchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),
    "lastRemindedAt" TIMESTAMP(3),
    "reminderCount" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PolicyAcknowledgementCampaign_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PolicyCampaignAudience" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "type" "AnnouncementAudienceType" NOT NULL,
    "targetId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PolicyCampaignAudience_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PolicyAcknowledgement" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "employeeId" TEXT,
    "policyId" TEXT NOT NULL,
    "policyVersion" INTEGER NOT NULL,
    "contentHash" TEXT NOT NULL,
    "statement" TEXT NOT NULL,
    "signerName" TEXT NOT NULL,
    "method" "PolicyAcknowledgementMethod" NOT NULL,
    "signatureImage" TEXT,
    "acknowledgedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ipAddress" TEXT,
    "userAgent" TEXT,

    CONSTRAINT "PolicyAcknowledgement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PolicyAcknowledgementCampaign_tenantId_idx" ON "PolicyAcknowledgementCampaign"("tenantId");

-- CreateIndex
CREATE INDEX "PolicyAcknowledgementCampaign_tenantId_status_idx" ON "PolicyAcknowledgementCampaign"("tenantId", "status");

-- CreateIndex
CREATE INDEX "PolicyAcknowledgementCampaign_tenantId_policyId_idx" ON "PolicyAcknowledgementCampaign"("tenantId", "policyId");

-- CreateIndex
CREATE INDEX "PolicyCampaignAudience_tenantId_idx" ON "PolicyCampaignAudience"("tenantId");

-- CreateIndex
CREATE INDEX "PolicyCampaignAudience_campaignId_idx" ON "PolicyCampaignAudience"("campaignId");

-- CreateIndex
CREATE INDEX "PolicyCampaignAudience_tenantId_type_targetId_idx" ON "PolicyCampaignAudience"("tenantId", "type", "targetId");

-- CreateIndex
CREATE INDEX "PolicyAcknowledgement_tenantId_idx" ON "PolicyAcknowledgement"("tenantId");

-- CreateIndex
CREATE INDEX "PolicyAcknowledgement_tenantId_userId_idx" ON "PolicyAcknowledgement"("tenantId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "PolicyAcknowledgement_campaignId_userId_key" ON "PolicyAcknowledgement"("campaignId", "userId");

-- AddForeignKey
ALTER TABLE "PolicyAcknowledgementCampaign" ADD CONSTRAINT "PolicyAcknowledgementCampaign_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PolicyAcknowledgementCampaign" ADD CONSTRAINT "PolicyAcknowledgementCampaign_policyId_tenantId_fkey" FOREIGN KEY ("policyId", "tenantId") REFERENCES "Policy"("id", "tenantId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PolicyCampaignAudience" ADD CONSTRAINT "PolicyCampaignAudience_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PolicyCampaignAudience" ADD CONSTRAINT "PolicyCampaignAudience_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "PolicyAcknowledgementCampaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PolicyAcknowledgement" ADD CONSTRAINT "PolicyAcknowledgement_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PolicyAcknowledgement" ADD CONSTRAINT "PolicyAcknowledgement_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "PolicyAcknowledgementCampaign"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

