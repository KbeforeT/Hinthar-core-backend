import test from "node:test"
import assert from "node:assert/strict"
import {
  buildSafeCsvBuffer,
  canImportKind,
  canRevertKind,
  canViewBatchKind,
  escapeCsvCell,
} from "../dist/academics/import-engine/import-engine.types.js"
import { StudentImportHandler } from "../dist/academics/import-engine/student-import.handler.js"
import { ImportEngineService } from "../dist/academics/import-engine/import-engine.service.js"

test("escapeCsvCell neutralizes spreadsheet formula injection", () => {
  assert.equal(escapeCsvCell("=CMD()"), "'=CMD()")
  assert.equal(escapeCsvCell("+1+1"), "'+1+1")
  assert.equal(escapeCsvCell("-2+3"), "'-2+3")
  assert.equal(escapeCsvCell("@SUM(A1)"), "'@SUM(A1)")
  const buf = buildSafeCsvBuffer(["Col"], [["=1+1"]]).toString("utf8")
  assert.ok(buf.includes("'=1+1"))
})

test("Import role matrix enforces ADMIN, ACADEMIC_ADMIN, STUDENT_SERVICE_ADMIN boundaries", () => {
  assert.equal(canImportKind("ADMIN", "STUDENTS"), true)
  assert.equal(canImportKind("ADMIN", "ACADEMIC_YEARS"), true)
  assert.equal(canImportKind("ACADEMIC_ADMIN", "STUDENTS"), true)
  assert.equal(canImportKind("ACADEMIC_ADMIN", "TIMETABLE"), true)
  assert.equal(canImportKind("STUDENT_SERVICE_ADMIN", "STUDENTS"), true)
  assert.equal(canImportKind("STUDENT_SERVICE_ADMIN", "ACADEMIC_YEARS"), false)
  assert.equal(canImportKind("FINANCE_ADMIN", "STUDENTS"), false)

  assert.equal(canViewBatchKind("STUDENT_SERVICE_ADMIN", "STUDENTS"), true)
  assert.equal(canViewBatchKind("STUDENT_SERVICE_ADMIN", "TEACHERS"), false)

  assert.equal(canRevertKind("ADMIN", "STUDENTS"), true)
  assert.equal(canRevertKind("ACADEMIC_ADMIN", "STUDENTS"), false)
  assert.equal(canRevertKind("ACADEMIC_ADMIN", "CLASSES"), true)
  assert.equal(canRevertKind("STUDENT_SERVICE_ADMIN", "STUDENTS"), false)
})

test("StudentImportHandler validates duplicate codes, frozen unfreeze guard, and missing refs", async () => {
  const mockEngine = new ImportEngineService({}, {})
  const handler = new StudentImportHandler(mockEngine)

  const fakeDb = {
    student: {
      findMany: async () => [
        {
          id: 1,
          uniqueCode: "HTK-001",
          name: "Frozen Student",
          isFrozen: true,
          accountStatus: "FROZEN",
          phone: "09111",
          parent: null,
          level: null,
          major: null,
        },
      ],
    },
    academicLevel: { findMany: async () => [{ id: "lv1", levelCode: "OL", title: "IGCSE O Level" }] },
    classGroup: { findMany: async () => [{ id: "c1", classCode: "K1", title: "K1", levelId: "lv1", academicYearId: "y1" }] },
    major: { findMany: async () => [] },
    academicYear: { findMany: async () => [{ id: "y1", label: "2026-2027", isCurrent: true, isClosed: false }] },
    course: { findMany: async () => [{ id: "crs1", courseCode: "PHY", title: "Physics" }] },
    parent: { findMany: async () => [] },
  }

  const payload = {
    fileName: "test.csv",
    fileHash: "abc",
    byteLength: 100,
    totalDataRows: 3,
    tabs: [
      {
        sheetName: "Sheet1",
        rows: [
          ["Student ID", "Full Name", "Level", "Class", "Status", "Subjects"],
          ["HTK-001", "Frozen Student", "IGCSE O Level", "K1", "ACTIVE", "Physics"],
          ["HTK-002", "New Student", "Missing Level", "K1", "ACTIVE", "UnknownSubj"],
          ["HTK-002", "Dup Code", "IGCSE O Level", "K1", "", "Physics"],
        ],
      },
    ],
  }

  // STUDENT_SERVICE_ADMIN cannot unfreeze HTK-001, missing level & unknown subject & dup code flagged
  const plan = await handler.plan(
    payload,
    { createMissing: false },
    { actorRole: "STUDENT_SERVICE_ADMIN", actorEmail: "ssa@hinthar.edu.mm" },
    fakeDb,
  )
  assert.equal(plan.summary.total, 3)
  assert.equal(plan.summary.error, 3)
  assert.ok(plan.referenceData.missingLevels.includes("Missing Level"))
  assert.ok(plan.errors.some((e) => e.rowNumber === 2 && e.field === "Status"))
  assert.ok(plan.errors.some((e) => e.rowNumber === 3 && e.field === "Subjects"))
  assert.ok(plan.errors.some((e) => e.rowNumber === 4 && e.field === "Student ID"))
})
