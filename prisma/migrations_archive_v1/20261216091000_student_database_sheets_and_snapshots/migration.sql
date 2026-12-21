-- Step 2: Student Database Sheets, Subject History, Inactive Lifecycle & Immutable Closed-Year Snapshots

-- 1. Extend ClassGroup with sheet tab sortOrder and academicYearId index
ALTER TABLE "ClassGroup"
  ADD COLUMN "sortOrder" INTEGER NOT NULL DEFAULT 0;

CREATE INDEX "ClassGroup_academicYearId_idx" ON "ClassGroup"("academicYearId");

-- 2. Extend Student with address, remark, and status audit metadata
ALTER TABLE "Student"
  ADD COLUMN "address" TEXT,
  ADD COLUMN "remark" TEXT,
  ADD COLUMN "statusChangedAt" TIMESTAMP(3),
  ADD COLUMN "statusReason" TEXT,
  ADD COLUMN "statusChangedBy" TEXT;

-- Normalize legacy seeded frozen rows whose accountStatus was left as 'INACTIVE'
-- so FROZEN and INACTIVE (left school) remain strictly separate.
UPDATE "Student"
SET "accountStatus" = 'FROZEN'
WHERE "isFrozen" = true
  AND "accountStatus" = 'INACTIVE';

-- 3. Extend StudentEnrollment with seatNo, remark, separate inactive fields, and required indexes
ALTER TABLE "StudentEnrollment"
  ADD COLUMN "seatNo" INTEGER,
  ADD COLUMN "remark" TEXT,
  ADD COLUMN "inactiveAt" TEXT,
  ADD COLUMN "inactiveReason" TEXT,
  ADD COLUMN "statusChangedAt" TIMESTAMP(3),
  ADD COLUMN "statusChangedBy" TEXT;

CREATE INDEX "StudentEnrollment_studentId_idx" ON "StudentEnrollment"("studentId");
CREATE INDEX "StudentEnrollment_academicYearId_idx" ON "StudentEnrollment"("academicYearId");
CREATE INDEX "StudentEnrollment_classId_idx" ON "StudentEnrollment"("classId");

-- 4. Extend AcademicYear with closedBy and closeReason
ALTER TABLE "AcademicYear"
  ADD COLUMN "closedBy" TEXT,
  ADD COLUMN "closeReason" TEXT;

-- 5. Clean up empty test academic year ("2026-2028", 2026-12-09 -> 2029-11-09) approved for removal
DELETE FROM "ClassGroup" cg
WHERE cg."academicYearId" = 'cmxfwetj1001dupjs4v3ewen3'
  AND NOT EXISTS (SELECT 1 FROM "ClassEnrollment" ce WHERE ce."classId" = cg."id")
  AND NOT EXISTS (SELECT 1 FROM "StudentEnrollment" se WHERE se."classId" = cg."id")
  AND NOT EXISTS (SELECT 1 FROM "ClassSchedule" cs WHERE cs."classId" = cg."id")
  AND NOT EXISTS (SELECT 1 FROM "Exam" ex WHERE ex."classId" = cg."id");

DELETE FROM "AcademicYear" ay
WHERE ay."id" = 'cmxfwetj1001dupjs4v3ewen3'
  AND NOT EXISTS (SELECT 1 FROM "StudentEnrollment" se WHERE se."academicYearId" = ay."id")
  AND NOT EXISTS (SELECT 1 FROM "Student" s WHERE s."academicYearId" = ay."id")
  AND NOT EXISTS (SELECT 1 FROM "ClassGroup" cg WHERE cg."academicYearId" = ay."id")
  AND NOT EXISTS (SELECT 1 FROM "Term" t WHERE t."academicYearId" = ay."id")
  AND NOT EXISTS (SELECT 1 FROM "Exam" ex WHERE ex."academicYearId" = ay."id")
  AND NOT EXISTS (SELECT 1 FROM "StudentInvoice" inv WHERE inv."academicYearId" = ay."id");

-- 6. Backfill natural Google Sheet tab ordering on ClassGroup (L1, L2A, L2B, L3, L4, L Online)
UPDATE "ClassGroup"
SET "sortOrder" = CASE UPPER(TRIM("title"))
  WHEN 'L1' THEN 10
  WHEN 'L2A' THEN 20
  WHEN 'L2B' THEN 30
  WHEN 'L3' THEN 40
  WHEN 'L4' THEN 50
  WHEN 'L ONLINE' THEN 60
  WHEN 'K1' THEN 10
  WHEN 'K2A' THEN 20
  WHEN 'K2B' THEN 30
  WHEN 'K3' THEN 40
  WHEN 'K4' THEN 50
  WHEN 'O LEVEL J BATCH' THEN 60
  ELSE 100
END;

-- 7. Link StudentSubjectEnrollment directly to StudentEnrollment and backfill current subjects
ALTER TABLE "StudentSubjectEnrollment"
  ADD COLUMN "enrollmentId" TEXT;

UPDATE "StudentSubjectEnrollment" sse
SET "enrollmentId" = se."id"
FROM "StudentEnrollment" se
WHERE sse."enrollmentId" IS NULL
  AND se."studentId" = sse."studentId"
  AND se."academicYearId" = sse."academicYearId";

DELETE FROM "StudentSubjectEnrollment"
WHERE "enrollmentId" IS NULL;

INSERT INTO "StudentSubjectEnrollment" (
  "id",
  "enrollmentId",
  "studentId",
  "courseId",
  "classId",
  "academicYearId",
  "campusId",
  "effectiveFrom",
  "effectiveTo",
  "status",
  "changedBy",
  "reason",
  "createdAt",
  "updatedAt"
)
SELECT
  'sse_' || md5(se."id" || ':' || sc."A"),
  se."id",
  se."studentId",
  sc."A",
  se."classId",
  se."academicYearId",
  se."campusId",
  CAST(ay."startDate" AS DATE),
  NULL,
  'ACTIVE',
  'migration',
  'Backfilled from Student.courses',
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM "StudentEnrollment" se
JOIN "_StudentCourses" sc ON sc."B" = se."studentId"
JOIN "AcademicYear" ay ON ay."id" = se."academicYearId"
WHERE se."deletedAt" IS NULL
  AND ay."isClosed" = false
  AND NOT EXISTS (
    SELECT 1
    FROM "StudentSubjectEnrollment" existing
    WHERE existing."enrollmentId" = se."id"
      AND existing."courseId" = sc."A"
      AND existing."effectiveTo" IS NULL
      AND existing."deletedAt" IS NULL
  );

ALTER TABLE "StudentSubjectEnrollment"
  ALTER COLUMN "enrollmentId" SET NOT NULL;

ALTER TABLE "StudentSubjectEnrollment"
  ADD CONSTRAINT "StudentSubjectEnrollment_enrollmentId_fkey"
  FOREIGN KEY ("enrollmentId") REFERENCES "StudentEnrollment"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "StudentSubjectEnrollment_enrollmentId_effectiveTo_idx"
  ON "StudentSubjectEnrollment"("enrollmentId", "effectiveTo");

CREATE INDEX "StudentSubjectEnrollment_courseId_idx"
  ON "StudentSubjectEnrollment"("courseId");

CREATE UNIQUE INDEX "StudentSubjectEnrollment_active_unique_idx"
  ON "StudentSubjectEnrollment"("enrollmentId", "courseId")
  WHERE "effectiveTo" IS NULL AND "deletedAt" IS NULL;

-- 8. Create immutable EnrollmentSnapshot table for closed academic years
CREATE TABLE "EnrollmentSnapshot" (
  "id" TEXT NOT NULL,
  "academicYearId" TEXT NOT NULL,
  "enrollmentId" TEXT NOT NULL,
  "studentId" INTEGER NOT NULL,
  "studentCode" TEXT NOT NULL,
  "studentName" TEXT NOT NULL,
  "classId" TEXT,
  "classCode" TEXT,
  "classTitle" TEXT,
  "classSortOrder" INTEGER NOT NULL DEFAULT 0,
  "seatNo" INTEGER,
  "finalSubjectsJson" JSONB NOT NULL,
  "subjectHistoryJson" JSONB NOT NULL,
  "status" TEXT NOT NULL,
  "statusChangedAt" TIMESTAMP(3),
  "statusReason" TEXT,
  "statusChangedBy" TEXT,
  "address" TEXT,
  "remark" TEXT,
  "guardianName" TEXT,
  "guardianPhone" TEXT,
  "sha256Hash" TEXT NOT NULL,
  "snapshottedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "snapshottedBy" TEXT NOT NULL,

  CONSTRAINT "EnrollmentSnapshot_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "EnrollmentSnapshot_enrollmentId_key" ON "EnrollmentSnapshot"("enrollmentId");
CREATE UNIQUE INDEX "EnrollmentSnapshot_studentId_academicYearId_key" ON "EnrollmentSnapshot"("studentId", "academicYearId");
CREATE INDEX "EnrollmentSnapshot_studentId_idx" ON "EnrollmentSnapshot"("studentId");
CREATE INDEX "EnrollmentSnapshot_academicYearId_idx" ON "EnrollmentSnapshot"("academicYearId");
CREATE INDEX "EnrollmentSnapshot_classId_idx" ON "EnrollmentSnapshot"("classId");
CREATE INDEX "EnrollmentSnapshot_academicYearId_classId_idx" ON "EnrollmentSnapshot"("academicYearId", "classId");

ALTER TABLE "EnrollmentSnapshot"
  ADD CONSTRAINT "EnrollmentSnapshot_academicYearId_fkey"
  FOREIGN KEY ("academicYearId") REFERENCES "AcademicYear"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "EnrollmentSnapshot"
  ADD CONSTRAINT "EnrollmentSnapshot_enrollmentId_fkey"
  FOREIGN KEY ("enrollmentId") REFERENCES "StudentEnrollment"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "EnrollmentSnapshot"
  ADD CONSTRAINT "EnrollmentSnapshot_studentId_fkey"
  FOREIGN KEY ("studentId") REFERENCES "Student"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- 9. Database-Layer Read-Only Enforcement (PostgreSQL Triggers)

-- 9a. EnrollmentSnapshot rows can NEVER be updated or deleted by anyone
CREATE OR REPLACE FUNCTION fn_prevent_enrollment_snapshot_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Closed academic year snapshot is strictly read-only and immutable.'
    USING ERRCODE = '55000';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_enrollment_snapshot_immutable
BEFORE UPDATE OR DELETE ON "EnrollmentSnapshot"
FOR EACH ROW
EXECUTE FUNCTION fn_prevent_enrollment_snapshot_mutation();

-- 9b. Once an AcademicYear is closed (isClosed = true), it cannot be reopened, edited, or deleted
-- (only clearing isCurrent = false when switching to a new current year is allowed)
CREATE OR REPLACE FUNCTION fn_prevent_closed_academic_year_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' AND OLD."isClosed" = true THEN
    RAISE EXCEPTION 'Closed academic year "%" is strictly read-only and cannot be deleted.', OLD."label"
      USING ERRCODE = '55000';
  END IF;

  IF TG_OP = 'UPDATE' AND OLD."isClosed" = true THEN
    IF NEW."isClosed" = true
       AND NEW."isCurrent" = false
       AND NEW."label" IS NOT DISTINCT FROM OLD."label"
       AND NEW."batchSeries" IS NOT DISTINCT FROM OLD."batchSeries"
       AND NEW."startDate" IS NOT DISTINCT FROM OLD."startDate"
       AND NEW."endDate" IS NOT DISTINCT FROM OLD."endDate"
       AND NEW."closedAt" IS NOT DISTINCT FROM OLD."closedAt"
       AND NEW."closedBy" IS NOT DISTINCT FROM OLD."closedBy"
       AND NEW."closeReason" IS NOT DISTINCT FROM OLD."closeReason" THEN
      RETURN NEW;
    END IF;

    RAISE EXCEPTION 'Closed academic year "%" is strictly read-only and cannot be reopened or modified.', OLD."label"
      USING ERRCODE = '55000';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_academic_year_closed_immutable
BEFORE UPDATE OR DELETE ON "AcademicYear"
FOR EACH ROW
EXECUTE FUNCTION fn_prevent_closed_academic_year_mutation();

-- 9c. Prevent any INSERT, UPDATE, or DELETE on StudentEnrollment / StudentSubjectEnrollment for closed years
CREATE OR REPLACE FUNCTION fn_prevent_closed_year_enrollment_mutation()
RETURNS TRIGGER AS $$
DECLARE
  v_closed BOOLEAN;
  v_label TEXT;
BEGIN
  IF TG_OP IN ('DELETE', 'UPDATE') THEN
    SELECT "isClosed", "label" INTO v_closed, v_label
    FROM "AcademicYear"
    WHERE "id" = OLD."academicYearId";

    IF v_closed = true THEN
      RAISE EXCEPTION 'Academic year "%" is closed and strictly read-only.', v_label
        USING ERRCODE = '55000';
    END IF;
  END IF;

  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    SELECT "isClosed", "label" INTO v_closed, v_label
    FROM "AcademicYear"
    WHERE "id" = NEW."academicYearId";

    IF v_closed = true THEN
      RAISE EXCEPTION 'Academic year "%" is closed and strictly read-only.', v_label
        USING ERRCODE = '55000';
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_closed_year_student_enrollment_guard
BEFORE INSERT OR UPDATE OR DELETE ON "StudentEnrollment"
FOR EACH ROW
EXECUTE FUNCTION fn_prevent_closed_year_enrollment_mutation();

CREATE TRIGGER trg_closed_year_subject_enrollment_guard
BEFORE INSERT OR UPDATE OR DELETE ON "StudentSubjectEnrollment"
FOR EACH ROW
EXECUTE FUNCTION fn_prevent_closed_year_enrollment_mutation();
