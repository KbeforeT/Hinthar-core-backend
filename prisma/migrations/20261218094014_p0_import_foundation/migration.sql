-- AlterTable
ALTER TABLE "AcademicYear" ADD COLUMN     "createdBy" TEXT,
ADD COLUMN     "lastImportBatchId" TEXT,
ADD COLUMN     "lastImportRow" INTEGER,
ADD COLUMN     "updatedBy" TEXT;

-- AlterTable
ALTER TABLE "ClassGroup" ADD COLUMN     "createdBy" TEXT,
ADD COLUMN     "lastImportBatchId" TEXT,
ADD COLUMN     "lastImportRow" INTEGER,
ADD COLUMN     "updatedBy" TEXT;

-- AlterTable
ALTER TABLE "Course" ADD COLUMN     "createdBy" TEXT,
ADD COLUMN     "lastImportBatchId" TEXT,
ADD COLUMN     "lastImportRow" INTEGER,
ADD COLUMN     "updatedBy" TEXT;

-- AlterTable
ALTER TABLE "ImportBatch" ADD COLUMN     "academicYearId" TEXT,
ADD COLUMN     "campusId" TEXT,
ADD COLUMN     "committedAt" TIMESTAMP(3),
ADD COLUMN     "createdCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "fileHash" TEXT,
ADD COLUMN     "idempotencyKey" TEXT,
ADD COLUMN     "importedByEmail" TEXT,
ADD COLUMN     "importedById" INTEGER,
ADD COLUMN     "kind" TEXT NOT NULL DEFAULT 'LEGACY',
ADD COLUMN     "optionsJson" TEXT,
ADD COLUMN     "parentBatchId" TEXT,
ADD COLUMN     "revertedAt" TIMESTAMP(3),
ADD COLUMN     "revertedBy" TEXT,
ADD COLUMN     "skippedCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "startedAt" TIMESTAMP(3),
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'COMMITTED',
ADD COLUMN     "templateVersion" TEXT,
ADD COLUMN     "updatedCount" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Parent" ADD COLUMN     "createdBy" TEXT,
ADD COLUMN     "lastImportBatchId" TEXT,
ADD COLUMN     "lastImportRow" INTEGER,
ADD COLUMN     "updatedBy" TEXT;

-- AlterTable
ALTER TABLE "Student" ADD COLUMN     "createdBy" TEXT,
ADD COLUMN     "lastImportBatchId" TEXT,
ADD COLUMN     "lastImportRow" INTEGER,
ADD COLUMN     "updatedBy" TEXT;

-- AlterTable
ALTER TABLE "Teacher" ADD COLUMN     "createdBy" TEXT,
ADD COLUMN     "lastImportBatchId" TEXT,
ADD COLUMN     "lastImportRow" INTEGER,
ADD COLUMN     "updatedBy" TEXT;

-- AlterTable
ALTER TABLE "Term" ADD COLUMN     "createdBy" TEXT,
ADD COLUMN     "lastImportBatchId" TEXT,
ADD COLUMN     "lastImportRow" INTEGER,
ADD COLUMN     "updatedBy" TEXT;

-- CreateTable
CREATE TABLE "ImportRow" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "rowNumber" INTEGER NOT NULL,
    "sheetName" TEXT,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT,
    "action" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "message" TEXT,
    "changedFieldsJson" TEXT,
    "beforeJson" TEXT,
    "afterJson" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ImportRow_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ImportRow_batchId_rowNumber_idx" ON "ImportRow"("batchId", "rowNumber");

-- CreateIndex
CREATE INDEX "ImportRow_batchId_status_idx" ON "ImportRow"("batchId", "status");

-- CreateIndex
CREATE INDEX "ImportRow_entityType_entityId_idx" ON "ImportRow"("entityType", "entityId");

-- CreateIndex
CREATE INDEX "ImportBatch_kind_status_createdAt_idx" ON "ImportBatch"("kind", "status", "createdAt");

-- CreateIndex
CREATE INDEX "ImportBatch_idempotencyKey_idx" ON "ImportBatch"("idempotencyKey");

-- CreateIndex
CREATE INDEX "ImportBatch_academicYearId_idx" ON "ImportBatch"("academicYearId");

-- CreateIndex
CREATE INDEX "ImportBatch_parentBatchId_idx" ON "ImportBatch"("parentBatchId");

-- AddForeignKey
ALTER TABLE "Course" ADD CONSTRAINT "Course_lastImportBatchId_fkey" FOREIGN KEY ("lastImportBatchId") REFERENCES "ImportBatch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClassGroup" ADD CONSTRAINT "ClassGroup_lastImportBatchId_fkey" FOREIGN KEY ("lastImportBatchId") REFERENCES "ImportBatch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Student" ADD CONSTRAINT "Student_lastImportBatchId_fkey" FOREIGN KEY ("lastImportBatchId") REFERENCES "ImportBatch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Parent" ADD CONSTRAINT "Parent_lastImportBatchId_fkey" FOREIGN KEY ("lastImportBatchId") REFERENCES "ImportBatch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Teacher" ADD CONSTRAINT "Teacher_lastImportBatchId_fkey" FOREIGN KEY ("lastImportBatchId") REFERENCES "ImportBatch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AcademicYear" ADD CONSTRAINT "AcademicYear_lastImportBatchId_fkey" FOREIGN KEY ("lastImportBatchId") REFERENCES "ImportBatch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Term" ADD CONSTRAINT "Term_lastImportBatchId_fkey" FOREIGN KEY ("lastImportBatchId") REFERENCES "ImportBatch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImportBatch" ADD CONSTRAINT "ImportBatch_parentBatchId_fkey" FOREIGN KEY ("parentBatchId") REFERENCES "ImportBatch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImportRow" ADD CONSTRAINT "ImportRow_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "ImportBatch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
