-- DropForeignKey
ALTER TABLE "PlacementQuestion" DROP CONSTRAINT "PlacementQuestion_majorId_fkey";

-- DropForeignKey
ALTER TABLE "PlacementTest" DROP CONSTRAINT "PlacementTest_majorId_fkey";

-- DropIndex
DROP INDEX "PlacementQuestion_levelId_majorId_isActive_idx";

-- DropIndex
DROP INDEX "PlacementTest_levelId_majorId_approvalStatus_idx";

-- AlterTable: Placement test is filtered by Level only (not Major)
ALTER TABLE "PlacementQuestion" DROP COLUMN "majorId";

-- AlterTable
ALTER TABLE "PlacementTest" DROP COLUMN "majorId";

-- AlterTable: Add studentId to Payment (backfill from Enrollment for existing rows)
ALTER TABLE "Payment" ADD COLUMN "studentId" TEXT;
UPDATE "Payment" p SET "studentId" = e."studentId" FROM "Enrollment" e WHERE p."enrollmentId" = e."id" AND p."studentId" IS NULL;
ALTER TABLE "Payment" ALTER COLUMN "studentId" SET NOT NULL;

-- CreateIndex
CREATE INDEX "PlacementQuestion_levelId_isActive_idx" ON "PlacementQuestion"("levelId", "isActive");

-- CreateIndex
CREATE INDEX "PlacementTest_levelId_approvalStatus_idx" ON "PlacementTest"("levelId", "approvalStatus");

-- CreateIndex
CREATE INDEX "Payment_studentId_status_idx" ON "Payment"("studentId", "status");

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
