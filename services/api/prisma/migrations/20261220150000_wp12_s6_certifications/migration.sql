-- CreateEnum
CREATE TYPE "CertificationVerification" AS ENUM ('PENDING', 'VERIFIED', 'REVOKED');

-- CreateTable
CREATE TABLE "CertificationType" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "validityMonths" INTEGER,
    "reminderOffsetsDays" INTEGER[] DEFAULT ARRAY[60, 30, 7]::INTEGER[],
    "requiresEvidence" BOOLEAN NOT NULL DEFAULT false,
    "isArchived" BOOLEAN NOT NULL DEFAULT false,
    "archivedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CertificationType_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmployeeCertification" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "typeId" TEXT NOT NULL,
    "issuer" TEXT,
    "numberEnc" TEXT,
    "numberLast4" TEXT,
    "issuedOn" DATE NOT NULL,
    "expiresOn" DATE,
    "verification" "CertificationVerification" NOT NULL DEFAULT 'PENDING',
    "verifiedById" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "revokedById" TEXT,
    "revokedAt" TIMESTAMP(3),
    "revokeReason" TEXT,
    "evidenceDocumentId" TEXT,
    "renewedFromId" TEXT,
    "supersededAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmployeeCertification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CertificationReminder" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "certificationId" TEXT NOT NULL,
    "offsetDays" INTEGER NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CertificationReminder_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CertificationType_tenantId_idx" ON "CertificationType"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "CertificationType_tenantId_key_key" ON "CertificationType"("tenantId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "EmployeeCertification_renewedFromId_key" ON "EmployeeCertification"("renewedFromId");

-- CreateIndex
CREATE INDEX "EmployeeCertification_tenantId_idx" ON "EmployeeCertification"("tenantId");

-- CreateIndex
CREATE INDEX "EmployeeCertification_tenantId_employeeId_idx" ON "EmployeeCertification"("tenantId", "employeeId");

-- CreateIndex
CREATE INDEX "EmployeeCertification_tenantId_typeId_idx" ON "EmployeeCertification"("tenantId", "typeId");

-- CreateIndex
CREATE INDEX "EmployeeCertification_tenantId_verification_expiresOn_idx" ON "EmployeeCertification"("tenantId", "verification", "expiresOn");

-- CreateIndex
CREATE INDEX "CertificationReminder_tenantId_idx" ON "CertificationReminder"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "CertificationReminder_certificationId_offsetDays_key" ON "CertificationReminder"("certificationId", "offsetDays");

-- AddForeignKey
ALTER TABLE "CertificationType" ADD CONSTRAINT "CertificationType_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeCertification" ADD CONSTRAINT "EmployeeCertification_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeCertification" ADD CONSTRAINT "EmployeeCertification_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeCertification" ADD CONSTRAINT "EmployeeCertification_typeId_fkey" FOREIGN KEY ("typeId") REFERENCES "CertificationType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeCertification" ADD CONSTRAINT "EmployeeCertification_renewedFromId_fkey" FOREIGN KEY ("renewedFromId") REFERENCES "EmployeeCertification"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CertificationReminder" ADD CONSTRAINT "CertificationReminder_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CertificationReminder" ADD CONSTRAINT "CertificationReminder_certificationId_fkey" FOREIGN KEY ("certificationId") REFERENCES "EmployeeCertification"("id") ON DELETE CASCADE ON UPDATE CASCADE;

