-- Self-reported downtime waits for review (WP-38.S3 residual). Existing rows default to
-- CONFIRMED, so every figure that read them yesterday reads them identically today.

-- CreateEnum
CREATE TYPE "WorkDowntimeReviewStatus" AS ENUM ('PENDING_REVIEW', 'CONFIRMED', 'REJECTED');

-- AlterTable
ALTER TABLE "WorkDowntimeEvent" ADD COLUMN     "reviewNote" TEXT,
ADD COLUMN     "reviewStatus" "WorkDowntimeReviewStatus" NOT NULL DEFAULT 'CONFIRMED',
ADD COLUMN     "reviewedAt" TIMESTAMP(3),
ADD COLUMN     "reviewedById" TEXT;

-- CreateIndex
CREATE INDEX "WorkDowntimeEvent_tenantId_reviewStatus_idx" ON "WorkDowntimeEvent"("tenantId", "reviewStatus");
