-- CreateTable
CREATE TABLE "ReportSnapshot" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "academicYearId" TEXT,
    "entityId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "payloadJson" JSONB NOT NULL,
    "sha256Hash" TEXT NOT NULL,
    "issuedBy" TEXT NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReportSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ReportSnapshot_academicYearId_type_issuedAt_idx" ON "ReportSnapshot"("academicYearId", "type", "issuedAt");

-- CreateIndex
CREATE INDEX "ReportSnapshot_entityId_issuedAt_idx" ON "ReportSnapshot"("entityId", "issuedAt");
