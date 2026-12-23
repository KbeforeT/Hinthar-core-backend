-- DropForeignKey
ALTER TABLE "PlacementQuestion" DROP CONSTRAINT "PlacementQuestion_levelId_fkey";

-- DropForeignKey
ALTER TABLE "PlacementTest" DROP CONSTRAINT "PlacementTest_levelId_fkey";

-- DropForeignKey
ALTER TABLE "PlacementTest" DROP CONSTRAINT "PlacementTest_studentId_fkey";

-- DropIndex
DROP INDEX "PlacementQuestion_levelId_isActive_idx";

-- DropIndex
DROP INDEX "PlacementTest_levelId_approvalStatus_idx";

-- DropIndex
DROP INDEX "PlacementTest_studentId_idx";

-- AlterTable: PlacementQuestion becomes standalone quiz keyed by quizTitle
ALTER TABLE "PlacementQuestion" ADD COLUMN "quizTitle" TEXT NOT NULL DEFAULT 'General Entry Quiz';
ALTER TABLE "PlacementQuestion" ALTER COLUMN "quizTitle" DROP DEFAULT;
ALTER TABLE "PlacementQuestion" DROP COLUMN "levelId";

-- AlterTable: PlacementTest becomes standalone entry-test record (Name, Email, Phone, QuizTitle, RegisterDate)
ALTER TABLE "PlacementTest" ADD COLUMN "quizTitle" TEXT NOT NULL DEFAULT 'General Entry Quiz';
ALTER TABLE "PlacementTest" ALTER COLUMN "quizTitle" DROP DEFAULT;
ALTER TABLE "PlacementTest" RENAME COLUMN "takenAt" TO "registerDate";
ALTER TABLE "PlacementTest" DROP COLUMN "levelId";
ALTER TABLE "PlacementTest" DROP COLUMN "studentId";

-- CreateIndex
CREATE INDEX "PlacementQuestion_quizTitle_isActive_idx" ON "PlacementQuestion"("quizTitle", "isActive");

-- CreateIndex
CREATE INDEX "PlacementTest_quizTitle_approvalStatus_idx" ON "PlacementTest"("quizTitle", "approvalStatus");

-- CreateIndex
CREATE INDEX "PlacementTest_email_idx" ON "PlacementTest"("email");
