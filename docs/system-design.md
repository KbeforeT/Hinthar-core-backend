# Hinthar Education Super App — Confirmed System Design & Architecture

Last updated: 2026-12-12

## 1. Two-App Ecosystem on One Core Backend

Hinthar Education operates as a **single source of truth** backend (`Hinthar-core-backend`, NestJS 11 + Prisma 6 + PostgreSQL) serving two strictly separated client applications:

1. **Internal Operations App** (`hinthar-student-service-admin`, Next.js 16)
   - **Actors:** Founder (`SUPERADMIN`), Student Service (`STUDENT_SERVICE_ADMIN`), Academic (`ACADEMIC_ADMIN`), Finance & Accounting (`FINANCE_ADMIN`), Gate Kiosk (`GATE_KIOSK`), Reception (`RECEPTION`).
   - **Audience Claim:** `aud: "internal"`.
2. **External Portal App** *(planned)*
   - **Actors:** `STUDENT`, `TEACHER`, `GUARDIAN`.
   - **Audience Claim:** `aud: "portal"` — connects only to `/portal/*` endpoints and never shares internal admin routes or browser bundles.

---

## 2. Confirmed Architecture Formula

> **NestJS Modular Monolith (`Controller → Service → Repository → Prisma`)**  
> **+ `(campusId, academicYearId)` ScopeGuard**  
> **+ `StudentEnrollment` (History/Promotion)**  
> **+ `deletedAt` & `AuditLog` (Zero Data Loss)**  
> **+ Dual Frontend (`Internal Admin` + `External Portal`)**

```text
Controller  ──►  DTO validation, @Roles(), @Audience(), @CurrentScope()
  │
Service     ──►  Business rules (Combined-Class payroll, Period lock, Promotion, AuditLog)
  │
Repository  ──►  Prisma queries with automatic `deletedAt: null` and `campusId` scoping
```

---

## 3. Patterns Adopted Directly (Non-Negotiable Core)

1. **Session-Scoped + Read-Only History (`AcademicYear.isClosed`)**
   - Every academic, attendance, assessment, and finance record belongs to an `AcademicYear`.
   - Once a batch/year is closed, it opens **read-only** so historical data can never be accidentally edited.

2. **Explicit `StudentEnrollment` + Transactional Promotion** *(planned Phase 2)*
   - Separate **`Student`** (permanent identity: `uniqueCode`, `checkInToken`, `isFrozen`) from **`StudentEnrollment`** (`studentId`, `academicYearId`, `campusId`, `levelId`, `classId`, `majorId`, `status`).
   - Promoting a student to a new year inserts a **new `StudentEnrollment` row** instead of overwriting their old year/class.

3. **Zero-Loss Protection (`deletedAt` + `isFrozen` + `AuditLog`)**
   - Every core table carries `createdAt`, `updatedAt`, `deletedAt` (soft delete — no hard `DELETE` on business data; Students use `isFrozen`).
   - Every create/update/freeze/payroll/finance action writes `(userId, campusId, action, entity, entityId, oldValue, newValue, at)` to **`AuditLog`**.
   - Automated daily `pg_dump` backups stored off-machine.

4. **Data-Driven `GradeSystem` → `GradeRule` & Two-Stage Marks (`ExamMark` → `FinalMark`)** *(planned Phase 3)*
   - Grade bands (`A*`, `A`, `B`, …) are stored as database rows per `AcademicLevel` / `AcademicYear`, not hardcoded.
   - Raw `ExamMark` entries roll up into locked `FinalMark` / `Result` inside an admin-controlled submission window.

5. **Append-Only Finance (`FeeStructure` → `Invoice` → `Payment` + `Expense`)** *(planned Phase 3)*
   - Payments and finalized monthly payrolls (`PayrollLock`) are **immutable** (mistakes are corrected with adjustment/credit entries, never silent edits).

---

## 4. Patterns Adapted for Hinthar Education

| Blueprint Pattern | Hinthar Adaptation |
|---|---|
| **`School` root** | Use **`Campus`** (**physical campuses only**: `Shwe Padauk`, `Shwe Hinthar`, `Ywama`). **`Online` is NOT a campus** — online classes/sessions (e.g., `L Online`) use `deliveryMode = ONLINE` (`IN_PERSON \| ONLINE`) inside their host physical campus (`Shwe Padauk`). `SUPERADMIN` (Founder) sees all campuses; internal branch staff are locked to `user.campusId`. |
| **`SchoolClass` + `Section`** | Keep Hinthar's **`AcademicLevel`** (`IGCSE O Level`, `IAL`, `Year 7/8/9`) + **`ClassGroup`** (`K2B`, `L2B`, `IAL D`) + **`Major`**. |
| **`AttendanceSession`** | Keep Hinthar's **3-layer attendance**: (1) **Gate QR Check-In** (`CheckIn` / `PendingScan` / `DailyArchive`), (2) **Subject Attendance** (`StudentSessionAttendance`), and (3) **Teacher & Guide Attendance** (with Combined-Class `K2B + K4 = 1 session` deduplication and Monthly `MMK` Payroll). |
| **Single App for 7 Actors** | Split into **2 Apps on 1 Backend**: **Internal App** (Founder, Student Service, Academic, Finance & Accounting, Gate/Reception) and **External App** (Student, Teacher, Guardian) using separate JWT audiences (`internal` vs `portal`). |
| **`Person` inheritance** | Keep separate `Student`, `Teacher`, `Guide`, `Guardian` tables in Prisma, each optionally linked to a `User` login (`userId`) for Google OAuth / Portal access. |

---

## 5. Patterns Skipped (Out of Scope for Now)

- **Library (`Book`, `BookLoan`)** and **Hostel (`Hostel`, `Room`, `HostelAllocation`)** — omitted unless Hinthar operates a library or boarding house later.
