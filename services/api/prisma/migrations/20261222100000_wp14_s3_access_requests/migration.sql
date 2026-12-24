-- CreateEnum
CREATE TYPE "AccessResourceKind" AS ENUM ('APPLICATION', 'SYSTEM', 'FOLDER', 'VPN', 'DEVICE_POLICY', 'OTHER');

-- CreateEnum
CREATE TYPE "AccessRequestStatus" AS ENUM ('REQUESTED', 'APPROVED', 'REJECTED', 'PROVISION_PENDING', 'PROVISIONED', 'REVOKE_PENDING', 'REVOKED', 'CANCELLED');

-- CreateTable
CREATE TABLE "AccessResource" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "AccessResourceKind" NOT NULL DEFAULT 'APPLICATION',
    "description" TEXT,
    "ownerEmployeeId" TEXT,
    "provisionerEmployeeId" TEXT,
    "archivedAt" TIMESTAMP(3),
    "archivedById" TEXT,
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AccessResource_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccessRequest" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "resourceId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "requestedById" TEXT NOT NULL,
    "justification" TEXT NOT NULL,
    "status" "AccessRequestStatus" NOT NULL DEFAULT 'REQUESTED',
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "provisionStartedAt" TIMESTAMP(3),
    "provisionStartedById" TEXT,
    "provisionedAt" TIMESTAMP(3),
    "provisionedById" TEXT,
    "confirmationReference" TEXT,
    "failedAt" TIMESTAMP(3),
    "failureReason" TEXT,
    "revokeRequestedAt" TIMESTAMP(3),
    "revokeRequestedById" TEXT,
    "revokeReason" TEXT,
    "revokedAt" TIMESTAMP(3),
    "revokedById" TEXT,
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AccessRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccessRequestEvent" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "fromStatus" "AccessRequestStatus",
    "toStatus" "AccessRequestStatus" NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AccessRequestEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AccessResource_tenantId_idx" ON "AccessResource"("tenantId");

-- CreateIndex
CREATE INDEX "AccessResource_tenantId_kind_idx" ON "AccessResource"("tenantId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "AccessResource_tenantId_key_key" ON "AccessResource"("tenantId", "key");

-- CreateIndex
CREATE INDEX "AccessRequest_tenantId_idx" ON "AccessRequest"("tenantId");

-- CreateIndex
CREATE INDEX "AccessRequest_tenantId_status_idx" ON "AccessRequest"("tenantId", "status");

-- CreateIndex
CREATE INDEX "AccessRequest_tenantId_employeeId_idx" ON "AccessRequest"("tenantId", "employeeId");

-- CreateIndex
CREATE INDEX "AccessRequest_tenantId_resourceId_idx" ON "AccessRequest"("tenantId", "resourceId");

-- CreateIndex
CREATE INDEX "AccessRequestEvent_tenantId_idx" ON "AccessRequestEvent"("tenantId");

-- CreateIndex
CREATE INDEX "AccessRequestEvent_requestId_createdAt_idx" ON "AccessRequestEvent"("requestId", "createdAt");

-- AddForeignKey
ALTER TABLE "AccessResource" ADD CONSTRAINT "AccessResource_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccessRequest" ADD CONSTRAINT "AccessRequest_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccessRequest" ADD CONSTRAINT "AccessRequest_resourceId_fkey" FOREIGN KEY ("resourceId") REFERENCES "AccessResource"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccessRequestEvent" ADD CONSTRAINT "AccessRequestEvent_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccessRequestEvent" ADD CONSTRAINT "AccessRequestEvent_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "AccessRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- One open request per person and resource. Prisma cannot express a partial unique index; the
-- service maps the violation to 409 ACCESS_REQUEST_ALREADY_OPEN.
CREATE UNIQUE INDEX "AccessRequest_one_open_per_employee_resource"
  ON "AccessRequest" ("tenantId", "resourceId", "employeeId")
  WHERE "status" IN ('REQUESTED', 'APPROVED', 'PROVISION_PENDING', 'PROVISIONED', 'REVOKE_PENDING');
