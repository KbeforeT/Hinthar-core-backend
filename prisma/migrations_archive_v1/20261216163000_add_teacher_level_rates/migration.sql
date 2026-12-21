-- CreateTable
CREATE TABLE "TeacherLevelRate" (
    "id" TEXT NOT NULL,
    "teacherId" TEXT NOT NULL,
    "levelId" TEXT NOT NULL,
    "hourlyRate" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TeacherLevelRate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TeacherLevelRate_levelId_idx" ON "TeacherLevelRate"("levelId");

-- CreateIndex
CREATE UNIQUE INDEX "TeacherLevelRate_teacherId_levelId_key" ON "TeacherLevelRate"("teacherId", "levelId");

-- AddForeignKey
ALTER TABLE "TeacherLevelRate" ADD CONSTRAINT "TeacherLevelRate_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "Teacher"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeacherLevelRate" ADD CONSTRAINT "TeacherLevelRate_levelId_fkey" FOREIGN KEY ("levelId") REFERENCES "AcademicLevel"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
