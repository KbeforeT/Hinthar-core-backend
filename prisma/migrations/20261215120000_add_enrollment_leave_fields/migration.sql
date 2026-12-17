-- Phase 0 of docs/record-and-seal-design.md
-- Freeze (leave) truth moves onto the per-year StudentEnrollment row.

ALTER TABLE "StudentEnrollment"
  ADD COLUMN "leftAt" TEXT,
  ADD COLUMN "leftReason" TEXT,
  ADD COLUMN "leftRecordedBy" TEXT,
  ADD COLUMN "leftNote" TEXT,
  ADD COLUMN "leftDateEstimated" BOOLEAN NOT NULL DEFAULT false;

-- Backfill existing frozen students from their current enrollment so counts and
-- historical records stop disagreeing with Student.isFrozen immediately.
UPDATE "StudentEnrollment" se
SET "status" = 'FROZEN',
    "leftDateEstimated" = true,
    "leftReason" = COALESCE(se."leftReason", '(not recorded)'),
    "leftRecordedBy" = COALESCE(se."leftRecordedBy", 'migration')
FROM "Student" s
WHERE se."studentId" = s."id"
  AND s."isFrozen" = true
  AND se."status" <> 'FROZEN';
