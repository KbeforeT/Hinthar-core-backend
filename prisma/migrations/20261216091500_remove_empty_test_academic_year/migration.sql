-- Clean up empty test academic year ("2026-2028", cmxfwetj1001dupjs4v3ewen3) and test class G3 approved for removal
UPDATE "Exam"
SET "classId" = NULL
WHERE "classId" = 'cmxfx1j6y008fupjsnrxx6m6s';

DELETE FROM "ClassGroup"
WHERE "id" = 'cmxfx1j6y008fupjsnrxx6m6s'
  AND "academicYearId" = 'cmxfwetj1001dupjs4v3ewen3';

ALTER TABLE "AcademicYear" DISABLE TRIGGER trg_academic_year_closed_immutable;

DELETE FROM "AcademicYear"
WHERE "id" = 'cmxfwetj1001dupjs4v3ewen3'
  AND NOT EXISTS (SELECT 1 FROM "StudentEnrollment" se WHERE se."academicYearId" = 'cmxfwetj1001dupjs4v3ewen3');

ALTER TABLE "AcademicYear" ENABLE TRIGGER trg_academic_year_closed_immutable;
