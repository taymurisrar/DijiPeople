-- CreateEnum
CREATE TYPE "AccessProvisioningOperation" AS ENUM ('PROVISION', 'REVOKE');

-- CreateEnum
CREATE TYPE "AccessProvisioningAttemptStatus" AS ENUM ('PENDING', 'CONFIRMED', 'FAILED', 'UNCERTAIN');

-- AlterTable
ALTER TABLE "AccessResource" ADD COLUMN     "providerConfig" JSONB,
ADD COLUMN     "providerKey" TEXT NOT NULL DEFAULT 'manual';

-- AlterTable
ALTER TABLE "AccessRequestEvent" ALTER COLUMN "actorUserId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "AccessProvisioningAttempt" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "operation" "AccessProvisioningOperation" NOT NULL,
    "providerKey" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "attemptNo" INTEGER NOT NULL,
    "status" "AccessProvisioningAttemptStatus" NOT NULL DEFAULT 'PENDING',
    "externalReference" TEXT,
    "failureReason" TEXT,
    "requestedById" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "settledAt" TIMESTAMP(3),

    CONSTRAINT "AccessProvisioningAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccessProvisioningCredential" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "providerKey" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "encryptedSecret" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    "revokedById" TEXT,

    CONSTRAINT "AccessProvisioningCredential_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccessProvisioningCallback" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "credentialId" TEXT NOT NULL,
    "nonce" TEXT NOT NULL,
    "attemptId" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AccessProvisioningCallback_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AccessProvisioningAttempt_tenantId_idx" ON "AccessProvisioningAttempt"("tenantId");

-- CreateIndex
CREATE INDEX "AccessProvisioningAttempt_requestId_startedAt_idx" ON "AccessProvisioningAttempt"("requestId", "startedAt");

-- CreateIndex
CREATE UNIQUE INDEX "AccessProvisioningAttempt_tenantId_requestId_operation_atte_key" ON "AccessProvisioningAttempt"("tenantId", "requestId", "operation", "attemptNo");

-- CreateIndex
CREATE INDEX "AccessProvisioningCredential_tenantId_idx" ON "AccessProvisioningCredential"("tenantId");

-- CreateIndex
CREATE INDEX "AccessProvisioningCredential_tenantId_providerKey_idx" ON "AccessProvisioningCredential"("tenantId", "providerKey");

-- CreateIndex
CREATE INDEX "AccessProvisioningCallback_tenantId_idx" ON "AccessProvisioningCallback"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "AccessProvisioningCallback_credentialId_nonce_key" ON "AccessProvisioningCallback"("credentialId", "nonce");

-- AddForeignKey
ALTER TABLE "AccessProvisioningAttempt" ADD CONSTRAINT "AccessProvisioningAttempt_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccessProvisioningAttempt" ADD CONSTRAINT "AccessProvisioningAttempt_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "AccessRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccessProvisioningCredential" ADD CONSTRAINT "AccessProvisioningCredential_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccessProvisioningCallback" ADD CONSTRAINT "AccessProvisioningCallback_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

