-- CreateEnum
CREATE TYPE "ServiceRequestStatus" AS ENUM ('SUBMITTED', 'CANCELLED');

-- CreateTable
CREATE TABLE "ServiceCatalogItem" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "category" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isVisible" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT NOT NULL,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ServiceCatalogItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServiceRequestType" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "catalogItemId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "formFields" JSONB NOT NULL,
    "slaPolicyId" TEXT,
    "workflowId" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "createdById" TEXT NOT NULL,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ServiceRequestType_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServiceRequest" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "catalogItemId" TEXT NOT NULL,
    "typeId" TEXT NOT NULL,
    "requesterUserId" TEXT NOT NULL,
    "typeName" TEXT NOT NULL,
    "typeRevision" INTEGER NOT NULL,
    "formSnapshot" JSONB NOT NULL,
    "answers" JSONB NOT NULL,
    "slaPolicyId" TEXT,
    "workflowId" TEXT,
    "status" "ServiceRequestStatus" NOT NULL DEFAULT 'SUBMITTED',
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelledAt" TIMESTAMP(3),

    CONSTRAINT "ServiceRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ServiceCatalogItem_tenantId_idx" ON "ServiceCatalogItem"("tenantId");

-- CreateIndex
CREATE INDEX "ServiceCatalogItem_tenantId_isVisible_idx" ON "ServiceCatalogItem"("tenantId", "isVisible");

-- CreateIndex
CREATE UNIQUE INDEX "ServiceCatalogItem_tenantId_name_key" ON "ServiceCatalogItem"("tenantId", "name");

-- CreateIndex
CREATE INDEX "ServiceRequestType_tenantId_idx" ON "ServiceRequestType"("tenantId");

-- CreateIndex
CREATE INDEX "ServiceRequestType_tenantId_catalogItemId_idx" ON "ServiceRequestType"("tenantId", "catalogItemId");

-- CreateIndex
CREATE UNIQUE INDEX "ServiceRequestType_catalogItemId_name_key" ON "ServiceRequestType"("catalogItemId", "name");

-- CreateIndex
CREATE INDEX "ServiceRequest_tenantId_idx" ON "ServiceRequest"("tenantId");

-- CreateIndex
CREATE INDEX "ServiceRequest_tenantId_requesterUserId_submittedAt_idx" ON "ServiceRequest"("tenantId", "requesterUserId", "submittedAt");

-- CreateIndex
CREATE INDEX "ServiceRequest_tenantId_status_submittedAt_idx" ON "ServiceRequest"("tenantId", "status", "submittedAt");

-- AddForeignKey
ALTER TABLE "ServiceCatalogItem" ADD CONSTRAINT "ServiceCatalogItem_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceRequestType" ADD CONSTRAINT "ServiceRequestType_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceRequestType" ADD CONSTRAINT "ServiceRequestType_catalogItemId_fkey" FOREIGN KEY ("catalogItemId") REFERENCES "ServiceCatalogItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceRequestType" ADD CONSTRAINT "ServiceRequestType_slaPolicyId_fkey" FOREIGN KEY ("slaPolicyId") REFERENCES "SlaPolicy"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceRequestType" ADD CONSTRAINT "ServiceRequestType_workflowId_fkey" FOREIGN KEY ("workflowId") REFERENCES "Workflow"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceRequest" ADD CONSTRAINT "ServiceRequest_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceRequest" ADD CONSTRAINT "ServiceRequest_catalogItemId_fkey" FOREIGN KEY ("catalogItemId") REFERENCES "ServiceCatalogItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceRequest" ADD CONSTRAINT "ServiceRequest_typeId_fkey" FOREIGN KEY ("typeId") REFERENCES "ServiceRequestType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

