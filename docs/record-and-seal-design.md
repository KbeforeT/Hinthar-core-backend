# Record & Seal Design (Approved - Not Implemented)

**Status:** Approved design. **Phase 0 & Phase 1 implemented 2026-12-15**; Phases 2-4 not started.
**Last updated:** 2026-12-15
**Scope:** Student, teacher, monthly and academic-year records; freeze semantics; closed-year seal; signed PDF and verification.
**Related:** [`shwe-padauk-student-service-and-yearly-records.md`](./shwe-padauk-student-service-and-yearly-records.md), [`../context/decision-log.md`](../context/decision-log.md)

---

## 1. Purpose

The current system stores **current state** and produces **reports**. It does not yet store **records** that cannot change. This design separates the two:

- **Live data** - operational tables, may change, audited.
- **Records** - per period, row-level, hashed, sealed, and read-only after close.

The school rule behind every decision: *data is gold*. A closed year is evidence, not a dashboard.

---

## 2. Approved Decisions

| # | Decision |
|---|---|
| 1 | Freeze means **left the school**, scoped to **one academic year** |
| 2 | No class change mid-year; class changes only at promotion (a batch may be skipped) |
| 3 | Freeze saves **leave date + reason + who recorded it** (+ optional note) |
| 4 | Closed year: **payments allowed**, everything else read-only |
| 5 | Reopen = **SUPER_ADMIN only**; old seal is superseded; re-close creates **seal v2** |
| 6 | Monthly record = **school summary + per-student + per-teacher detail** |
| 7 | Leaving stops **future invoices**; past invoices/payments untouched; **no refund** |
| 8 | Official output = **printed PDF, signed and stamped**, with a document number |
| 9 | Returning student = **same student, new yearly enrollment** |
| 10 | Keep **forever** + one **sealed yearly bundle stored off-system** |
| 11 | Records are **role-limited**; finance is a separate permission |
| 12 | Teacher record: **hours for all, payroll only for finance roles** |
| 13 | **One status: FROZEN = left** (no separate WITHDRAWN) |
| 14 | The seal is **fixed**; late payments are listed separately |
| 15 | Year close = **preview -> review -> close & seal** |
| 16 | After the leave date: excluded from roster/attendance; earlier rows kept and correctable |
| 17 | Year totals: **Total + Active + Left**; attendance stops at each leave date |
| 18 | Public **verify page** (status only, no personal data) |
| 19 | **Every month is sealed too** |
| 20 | Month seal is **automatic at 00:05 Asia/Yangon on the 1st** |
| 21 | Leave reason is **free text only** |
| 22 | Existing frozen students: estimate the leave date from last activity, mark as estimated, allow correction |

---

## 3. Current State vs Target

| Area | Now | Target |
|---|---|---|
| Freeze truth | `Student.isFrozen` (global) + two freeze endpoints | `StudentEnrollment.status` (per year), one endpoint |
| Leave date | Not stored | `leftAt` + reason + recorder |
| Yearly record frozen status | Reads today's `student.isFrozen` | Reads the record's own enrollment |
| Class on record | Taken from the URL, not validated | Must match the student's enrollment |
| Monthly record | Does not exist | Generated and sealed each month |
| Closed-year seal | `ReportSnapshot` stores a **summary** | Seal stores **row-level detail + manifest + hash** |
| Verify a document | None | Document number + QR + status-only page |
| Backups | Database only | Yearly sealed bundle stored off-system |

**Confirmed defects this design removes:**

1. Two freeze endpoints disagree: `POST /students/:id/freeze` does not sync the enrollment, `PATCH /student-management/:id/freeze` does (only for open years).
2. `reports.service.ts` puts the current `student.isFrozen` into a historical year record.
3. A yearly record can be generated for a class the student was never enrolled in.
4. Attendance denominators include students after they have left.

---

## 4. Domain Model

### 4.1 Student enrollment (the anchor)

One row per student per academic year. All record truth lives here.

```prisma
model StudentEnrollment {
  // existing
  status            String   @default("ACTIVE") // ACTIVE | PROMOTED | FROZEN
  enrolledAt        DateTime @default(now())

  // new
  leftAt            String?  // "YYYY-MM-DD", last active day (inclusive)
  leftReason        String?  // free text
  leftRecordedBy    String?  // staff email
  leftNote          String?
  leftDateEstimated Boolean  @default(false) // true for backfilled rows
}
```

Rules:

- `Student.isFrozen` becomes **legacy/derived**. Check-in, portal, attendance and reports read the **current year's enrollment**.
- A frozen student keeps the row and the class. The row is never deleted.
- Frozen count for a year = `enrollments.status = FROZEN` **for that year**.
- Returning student = same `Student.id` and `uniqueCode`, new enrollment row `ACTIVE`.

### 4.2 Period record

```prisma
model PeriodRecord {
  id             String   @id @default(cuid())
  subjectType    String   // STUDENT | TEACHER | SCHOOL
  subjectId      String
  periodType     String   // MONTH | YEAR
  periodKey      String   // "2026-12" | "2025-2026"
  academicYearId String?
  campusId       String?
  payloadJson    Json     // full rows, never totals only
  rowCount       Int
  hash           String   // sha256 of canonical JSON
  generatedAt    DateTime @default(now())
  sealedAt       DateTime?
  sealVersion    Int      @default(0)
  docNo          String?  @unique

  @@unique([subjectType, subjectId, periodType, periodKey])
  @@index([periodKey, subjectType])
}
```

### 4.3 Seal action (month and year share one table)

```prisma
model SealAction {
  id           String   @id @default(cuid())
  scopeType    String   // MONTH | YEAR
  scopeKey     String   // "2026-12" | academicYearId
  version      Int
  status       String   // VALID | SUPERSEDED
  manifestJson Json     // section -> { rowCount, hash }
  rootHash     String
  closedAt     DateTime @default(now())
  closedBy     String
  reason       String?  // required on reopen

  @@unique([scopeType, scopeKey, version])
}
```

Manifest sections for a year: `students`, `attendance`, `checkins`, `exams`, `teachers`, `finance`, `postClosePayments`.
Manifest sections for a month: the same, scoped to the month.
`rootHash` = sha256 of the manifest with recursively sorted keys.

### 4.4 Post-close payments

No new table. A payment made after a period is closed belongs to the **month it was paid**, so it is sealed in that month's record. The older year record shows:

- sealed totals (unchanged)
- a clearly marked line: "post-close payments - recorded in the `<month>` record"

---

## 5. Lifecycle Rules

| Event | Rule |
|---|---|
| Enroll | Create `StudentEnrollment` `ACTIVE` |
| Freeze (leave) | Set `status=FROZEN`, `leftAt`, `leftReason`, `leftRecordedBy`; stop future invoices from `leftAt`; keep past invoices |
| Return | New enrollment `ACTIVE`; old year remains `FROZEN` |
| Promote | New enrollment next year; may skip a batch (no row for the skipped year) |
| Attendance | Counts on or before `leftAt`; excluded from the denominator after `leftAt`; corrections before `leftAt` allowed |
| Closed year | Reject all writes except `InvoicePayment` and `AuditLog` |
| Reopen | `SUPER_ADMIN` only, with reason; current seal becomes `SUPERSEDED` |

---

## 6. Record Contents

| Record | Contains | Sealed |
|---|---|---|
| Student monthly | identity, class, status/leave info, attendance rows, marks, notices | Yes |
| Student yearly | all months + exams + finance (role-gated) | Yes |
| Teacher monthly | sessions (combined-class deduplicated), hours, attendance; payroll only finance | Yes |
| Teacher yearly | all months + payroll total | Yes |
| School monthly | Total/Active/Left, attendance %, absentees, teacher hours, finance totals | Yes |
| School yearly | classes, all students, all teachers, exams, finance, post-close list | Yes |

---

## 7. Seal Lifecycle

### 7.1 Month

1. At 00:05 Asia/Yangon on the 1st, generate the previous month for every student, teacher and the school.
2. If no data exists, still write a zero-seal, proving the month was empty.
3. Write `SealAction` v1 `VALID`, assign document numbers, mark `PeriodRecord.sealedAt`.
4. Any later payment or correction for that month becomes a new adjustment sealed in the month it occurred; the original month is not rewritten.

### 7.2 Year

1. **Preview**: compute section counts, row counts and hashes. No write.
2. **Review**: SUPER_ADMIN/ADMIN read the preview.
3. **Close & seal**: write `SealAction` v1, set `AcademicYear.isClosed=true` and `closedAt`.
4. **Reopen**: SUPER_ADMIN + reason -> `isClosed=false`, seal `SUPERSEDED`.
5. **Re-close**: write `SealAction` v2.

### 7.3 Integrity

- `PeriodRecord.hash` protects an individual record.
- `SealAction.rootHash` protects the whole period.
- A mismatch on read is reported as `TAMPERED`, never silently ignored.

---

## 8. Documents and Verification

### 8.1 Numbering

- Period document: `SP-<year>-M<MM>-<hash8>-v<version>` (month) or `SP-<year>-YR-<hash8>-v<version>` (year)
- Student copy: append `-S<uniqueCode>`; teacher copy: `-T<teacherCode>`

### 8.2 Signed PDF

Header: school, document number, period, seal version, root hash (short form).
Body: the record.
Footer: Principal / Admin signature lines, stamp area, and the note: "Printed PDF is Latin-only; CSV is the Unicode-complete copy."

### 8.3 Verify page

- QR on the PDF opens a public, rate-limited page.
- It shows only: document type, period, status (`VALID` / `SUPERSEDED`), issue date.
- No names, no marks, no finance.
- Unknown or tampered numbers return `NOT FOUND`.

---

## 9. Access Matrix

| Role | Identity/attendance/marks | Finance | Payroll |
|---|---|---|---|
| `SUPER_ADMIN` | Yes | Yes | Yes |
| `ADMIN` | Yes | Yes | Yes |
| `STUDENT_SERVICE_ADMIN` | Yes | No | No |
| `FINANCE_ADMIN` | Yes | Yes | Yes |
| `TEACHER` | Own classes only | No | No |

---

## 10. Retention and Off-System Bundle

- Records are kept forever in the database.
- Once per year, generate a bundle: signed year PDF + month PDFs + CSV files + `manifest.json` + `rootHash.txt`.
- Store the bundle outside the system (external drive or approved cloud folder).
- The bundle must be readable without the application: PDFs for people, CSV for Excel, JSON for verification.

---

## 11. Migration / Backfill

For every existing student with `isFrozen = true`:

1. Find their current (or most recent) enrollment.
2. Set `status = FROZEN`.
3. Set `leftAt` to the latest of: last check-in date, last student-attendance date, `updatedAt` date (converted to Asia/Yangon).
4. Set `leftDateEstimated = true`, `leftReason = "(not recorded)"`, `leftRecordedBy = "migration"`.
5. Produce a dry-run report (student, estimated date, source) for review before applying.
6. Keep `Student.isFrozen` for one release, then remove it from read paths.

---

## 12. Implementation Phases

| Phase | Work | Estimate |
|---|---|---|
| 0 ✅ | Enrollment leave fields, one freeze path, backfill, fix yearly/archive frozen source, validate class, attendance boundary, tests — **done 2026-12-15** | 2 days |
| 1 ✅ | `PeriodRecord` + monthly generation + month-end scheduler + monthly UI — **done 2026-12-15** | 3 days |
| 2 | `SealAction` + two-step year close + reopen + signed PDF + verify page | 4 days |
| 3 | Yearly off-system bundle | 2 days |
| 4 | Access matrix, docs, E2E test, seed refresh | 2 days |

### Phase 0 as implemented (2026-12-15)

- Migration `20261215120000_add_enrollment_leave_fields` (applied to the local database).
- `src/common/utils/student-freeze.util.ts` is the only freeze write path; both endpoints delegate to it.
- Freeze requires `leftAt` inside the academic year and a non-empty `leftReason`; closed years are rejected.
- `updateStudent` rejects `isFrozen` and points callers to the freeze endpoint.
- Yearly student record reads `enrollment.status/leftAt/leftReason`, validates the class, and filters attendance after `leftAt`.
- Archive, dashboard frozen counts, and class roster read per-year enrollment status.
- Cohort/workflow rosters accept a date so students who left later stay visible for pre-leave corrections.
- Promotion skips frozen students; soft delete records a leave date on the current enrollment.
- `scripts/backfill-frozen-leavers.mjs` (dry-run by default) estimated 5 existing frozen students; applied with `leftDateEstimated = true`.
- Frontend: `FreezeStudentModal` (date + reason + note) on `/academic-setup` and `/check-in`.

---

## 13. Non-Goals

- No event sourcing and no hash-chained event ledger.
- No mid-year placement history table (decision 2 makes it unnecessary).
- No HR module, no refunds/credits.
- No Myanmar font in PDF for now (decision 8 + the Latin-only rule); CSV is the Unicode copy.

---

## 14. Assumptions (confirmed 2026-12-15)

1. `leftAt` is the last day present (inclusive); the student is excluded from the next day.
2. Month seal runs at 00:05 Asia/Yangon on the 1st; empty months still seal.
3. A skipped promotion year simply has no enrollment row.
4. Free-text reasons mean reason statistics are not available.
5. The verify page is reachable without login and shows status only.

---

## 15. Open Items

- Bundle format: add a zip dependency, or ship a folder + manifest (zero-dependency currently).
- Verify page host: same internal app or a separate small service.
- Teacher leave/exit is not modeled (only students).
- Free-text reasons: revisit only if reason statistics become a requirement.
