-- CreateTable
CREATE TABLE "PeriodRecord" (
    "id" TEXT NOT NULL,
    "subjectType" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "periodType" TEXT NOT NULL,
    "periodKey" TEXT NOT NULL,
    "academicYearId" TEXT,
    "campusId" TEXT,
    "payloadJson" JSONB NOT NULL,
    "rowCount" INTEGER NOT NULL,
    "hash" TEXT NOT NULL,
    "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sealedAt" TIMESTAMP(3),
    "sealVersion" INTEGER NOT NULL DEFAULT 0,
    "docNo" TEXT,

    CONSTRAINT "PeriodRecord_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PeriodRecord_docNo_key" ON "PeriodRecord"("docNo");

-- CreateIndex
CREATE UNIQUE INDEX "PeriodRecord_subjectType_subjectId_periodType_periodKey_key" ON "PeriodRecord"("subjectType", "subjectId", "periodType", "periodKey");

-- CreateIndex
CREATE INDEX "PeriodRecord_periodKey_subjectType_idx" ON "PeriodRecord"("periodKey", "subjectType");

-- CreateIndex
CREATE INDEX "PeriodRecord_academicYearId_periodType_periodKey_idx" ON "PeriodRecord"("academicYearId", "periodType", "periodKey");
