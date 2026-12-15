-- CreateEnum
CREATE TYPE "AnnouncementCategory" AS ENUM ('EVENT', 'EXAM', 'HOLIDAY', 'GENERAL');

-- CreateEnum
CREATE TYPE "AnnouncementAudience" AS ENUM ('ALL_CAMPUS', 'LEVEL', 'CLASS');

-- CreateEnum
CREATE TYPE "AnnouncementStatus" AS ENUM ('DRAFT', 'PUBLISHED');

-- CreateEnum
CREATE TYPE "StudentNoticeCategory" AS ENUM ('ATTENDANCE_WARNING', 'BEHAVIOR', 'ACADEMIC', 'GENERAL');

-- CreateEnum
CREATE TYPE "NoticeSeverity" AS ENUM ('INFO', 'WARNING', 'URGENT');

-- CreateEnum
CREATE TYPE "StudentNoticeStatus" AS ENUM ('SENT', 'ACKNOWLEDGED', 'RESOLVED');

-- CreateTable
CREATE TABLE "Announcement" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "category" "AnnouncementCategory" NOT NULL DEFAULT 'GENERAL',
    "audienceType" "AnnouncementAudience" NOT NULL DEFAULT 'ALL_CAMPUS',
    "campusId" TEXT,
    "levelId" TEXT,
    "classId" TEXT,
    "targetRoles" TEXT[] DEFAULT ARRAY['STUDENT', 'PARENT']::TEXT[],
    "eventDate" TEXT,
    "status" "AnnouncementStatus" NOT NULL DEFAULT 'DRAFT',
    "publishedAt" TIMESTAMP(3),
    "createdById" INTEGER,
    "createdByName" TEXT,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Announcement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StudentNotice" (
    "id" TEXT NOT NULL,
    "studentId" INTEGER NOT NULL,
    "campusId" TEXT,
    "category" "StudentNoticeCategory" NOT NULL DEFAULT 'GENERAL',
    "severity" "NoticeSeverity" NOT NULL DEFAULT 'WARNING',
    "title" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "notifiedParent" BOOLEAN NOT NULL DEFAULT true,
    "status" "StudentNoticeStatus" NOT NULL DEFAULT 'SENT',
    "resolvedNote" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "createdById" INTEGER,
    "createdByName" TEXT,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StudentNotice_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Announcement_campusId_status_createdAt_idx" ON "Announcement"("campusId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "Announcement_deletedAt_status_createdAt_idx" ON "Announcement"("deletedAt", "status", "createdAt");

-- CreateIndex
CREATE INDEX "StudentNotice_studentId_createdAt_idx" ON "StudentNotice"("studentId", "createdAt");

-- CreateIndex
CREATE INDEX "StudentNotice_campusId_status_createdAt_idx" ON "StudentNotice"("campusId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "StudentNotice_deletedAt_status_createdAt_idx" ON "StudentNotice"("deletedAt", "status", "createdAt");

-- AddForeignKey
ALTER TABLE "Announcement" ADD CONSTRAINT "Announcement_campusId_fkey" FOREIGN KEY ("campusId") REFERENCES "Campus"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Announcement" ADD CONSTRAINT "Announcement_levelId_fkey" FOREIGN KEY ("levelId") REFERENCES "AcademicLevel"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Announcement" ADD CONSTRAINT "Announcement_classId_fkey" FOREIGN KEY ("classId") REFERENCES "ClassGroup"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentNotice" ADD CONSTRAINT "StudentNotice_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentNotice" ADD CONSTRAINT "StudentNotice_campusId_fkey" FOREIGN KEY ("campusId") REFERENCES "Campus"("id") ON DELETE SET NULL ON UPDATE CASCADE;
