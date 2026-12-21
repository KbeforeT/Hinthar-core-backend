-- CreateIndex
CREATE INDEX "ClassGroup_academicYearId_levelId_idx" ON "ClassGroup"("academicYearId", "levelId");

-- CreateIndex
CREATE INDEX "ClassSchedule_classId_idx" ON "ClassSchedule"("classId");

-- CreateIndex
CREATE INDEX "ClassSchedule_courseId_idx" ON "ClassSchedule"("courseId");

-- CreateIndex
CREATE INDEX "ScheduleSession_date_idx" ON "ScheduleSession"("date");

-- CreateIndex
CREATE INDEX "ScheduleSession_teacherId_date_idx" ON "ScheduleSession"("teacherId", "date");

-- CreateIndex
CREATE INDEX "ScheduleSession_actualTeacherId_date_idx" ON "ScheduleSession"("actualTeacherId", "date");

-- CreateIndex
CREATE INDEX "TeacherSessionAttendance_teacherId_idx" ON "TeacherSessionAttendance"("teacherId");
