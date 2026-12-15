# Hinthar Education SuperApp — Modules, Screens, Navigation & Attributes Catalog

Last updated: 2026-12-14

> **Purpose (`docs/platform-catalog.md`):** Complete reference inventory of **every implemented module, screen, navigation flow, and database model attribute** verified from the live codebase, kept strictly separate from target mobile scope (`apps/external-mobile`).
> - Architecture & Design Patterns: [`./system-design.md`](./system-design.md)
> - Verified Runtime Status: [`../context/current-state.md`](../context/current-state.md)

---

## 1. Modules List

### 1.1 Monorepo Packages & Applications

| Workspace / Folder | Package Name | Stack | Status | Responsibility |
| :--- | :--- | :--- | :--- | :--- |
| `packages/hinthar-sdk` | `@hinthar/sdk` | Pure TypeScript | **Implemented** | Shared role constants, role-hierarchy authority rules, API DTO interfaces, and push message builders (zero UI/server framework imports). |
| `apps/core-backend` | `hinthar-core-backend` | NestJS 11 + Prisma 6 + PostgreSQL 16 | **Implemented** | Central REST API (`/api/v1`, Port `8000`), Swagger (`/api/docs`), JWT/OTP/Google JWKS auth, RBAC, Shwe Padauk scope, and SSE stream. |
| `apps/internal-admin` | `hinthar-student-service-admin` | Next.js 16 + React 19 + Tailwind v4 | **Implemented** | Internal Staff Web Console & `/api/*` BFF proxies (Port `3000`, `aud: "internal"`). |
| `apps/external-mobile` | *(target mobile app)* | Expo React Native (TypeScript) | **Target / Planned** | Android (`APK` / Play Store) & iOS (`App Store`) SuperApp for `STUDENT`, `GUARDIAN`, and `TEACHER` (`aud: "portal"` + native FCM/APNs push). |

---

### 1.2 Backend NestJS Modules (`apps/core-backend/src/`)

All internal endpoints sit under `/api/v1` and enforce deny-by-default `RolesGuard` (`SUPER_ADMIN` automatically satisfies any route allowing `ADMIN`, while `@Roles(SUPER_ADMIN)` is strictly exclusive to `SUPER_ADMIN`).

| Module | Path | API Prefix | Guards & Allowed Roles | Responsibility |
| :--- | :--- | :--- | :--- | :--- |
| `PrismaModule` | `src/prisma/` | *(Global DB provider)* | Internal service | Global `PrismaService` connection lifecycle. |
| `AuthModule` | `src/modules/auth/` | `/api/v1/auth` | Public login/OTP/Google; `JwtAuthGuard` on `/me`, `/change-password`; **`SUPER_ADMIN` only** on `/staff*` & `/super-admins*` | Email+Password login, 6-digit email OTP, Google JWKS login, Place 1 Staff/Admin CRUD (`/auth/staff`), and Place 2 Super Admin Vault (`/auth/super-admins`). |
| `AuditModule` | `src/audit/` | `/api/v1/audit-logs` | `ADMIN` (and `SUPER_ADMIN`) | `AuditInterceptor` mutation logging and recent audit log queries. |
| `EventsModule` | `src/events/` | `/api/v1/events` | All `StaffRole`s | `@Sse("stream")` real-time entity-change stream (`EventsInterceptor`). |
| `CampusesModule` | `src/campuses/` | `/api/v1/campuses` | `ADMIN` (read/write) | Physical campus records (`Shwe Padauk` `CMP-SP`, `Shwe Hinthar`, `Ywama`). |
| `LevelsModule` | `src/levels/` | `/api/v1/levels` | `ADMIN`, `STUDENT_SERVICE_ADMIN`, `ACADEMIC_ADMIN` | `AcademicLevel` CRUD (`Year 7–9`, `IGCSE O Level`, `IAL`). |
| `MajorsModule` | `src/majors/` | `/api/v1/majors` | `ADMIN`, `STUDENT_SERVICE_ADMIN`, `ACADEMIC_ADMIN` | `Major` curriculum specialization bundles (`Major <-> Course[]`). |
| `CoursesModule` | `src/courses/` | `/api/v1/courses` | `ADMIN`, `STUDENT_SERVICE_ADMIN`, `ACADEMIC_ADMIN` | Single authoritative Subject catalog (`Course`, soft-delete enabled). |
| `ClassesModule` | `src/classes/` | `/api/v1/classes` | `ScopeGuard` + `ADMIN`, `STUDENT_SERVICE_ADMIN`, `ACADEMIC_ADMIN` | `ClassGroup` (cohorts), `DeliveryMode` (`IN_PERSON` / `ONLINE`), and `ClassEnrollment` student assignment. |
| `StudentsModule` | `src/modules/students/` | `/api/v1/students` | `ScopeGuard` + `ADMIN`, `STUDENT_SERVICE_ADMIN` | Scoped student list (`StudentsRepository`), create, bulk import, QR token rotation, and freeze toggle. |
| `StudentManagementModule` | `src/student-management/` | `/api/v1/student-management` | `ScopeGuard` + `ADMIN`, `STUDENT_SERVICE_ADMIN`, `ACADEMIC_ADMIN`, `FINANCE_ADMIN` | Enriched student directory CRUD, metadata, on-demand QR PNG (`/:id/qr`), QR regeneration, and multi-year promotion. |
| `ParentsModule` | `src/parents/` | `/api/v1/parents` | `ADMIN`, `STUDENT_SERVICE_ADMIN` | `Parent` / Guardian directory CRUD linked to students. |
| `TeachersModule` | `src/teachers/` | `/api/v1/teachers` | `ADMIN`, `ACADEMIC_ADMIN` | `Teacher` faculty directory CRUD and hourly rates (soft-delete enabled). |
| `GuidesModule` | `src/guides/` | `/api/v1/guides` | `ScopeGuard` + `ADMIN`, `ACADEMIC_ADMIN`, `FINANCE_ADMIN` | `Guide` directory and `GuideAttendance` tracking. |
| `SchedulesModule` | `src/schedules/` | `/api/v1/schedules` | `ScopeGuard` + `ADMIN`, `ACADEMIC_ADMIN`, `STUDENT_SERVICE_ADMIN` | Weekly `ClassSchedule` slots, batch sync, and schedule versioning (`ACTIVE`, `PENDING`, `ARCHIVED`, `stage`, `confirm`, `restore`). |
| `AcademicsModule` | `src/academics/` | `/api/v1/academics` | `ScopeGuard` + `ADMIN`, `ACADEMIC_ADMIN` (selected read routes open to `STUDENT_SERVICE_ADMIN` / `FINANCE_ADMIN`) | `AcademicYear` & `Term` management, `ScheduleSession` generation, cover/substitute sessions, `StudentSessionAttendance`, `TeacherSessionAttendance`, combined-cohort teacher deduplication, and attendance/payroll reports. |
| `AttendanceModule` | `src/modules/attendance/` | `/api/v1/attendance` | `ScopeGuard` + station-scoped roles (`GATE_KIOSK`, `RECEPTION`, `STUDENT_SERVICE_ADMIN`, `ADMIN`) | Gate QR `PendingScan` queue, Reception `CheckIn` commit (+ transactional `GATE_ARRIVAL` parent `Notification`), daily roll, soft-delete undo, and `DailyArchive` snapshots. |
| `GradingModule` | `src/grading/` | `/api/v1/grading` | `ScopeGuard` + `ADMIN`, `ACADEMIC_ADMIN`, `TEACHER` | `GradeSystem`, `GradeRule`, `Exam`, and `ExamMark` management. |
| `FinanceModule` | `src/finance/` | `/api/v1/finance` | `ScopeGuard` + `ADMIN`, `FINANCE_ADMIN` | `FeeStructure`, `StudentInvoice`, `InvoicePayment`, `SchoolExpense`, and `PayrollLock` *(business rules frozen pending Finance interview)*. |
| `CardCoversModule` | `src/card-covers/` | `/api/v1/card-covers` | All `StaffRole`s (`GET`); `ADMIN`, `STUDENT_SERVICE_ADMIN`, `ACADEMIC_ADMIN` (`PUT`) | Persistent dashboard/cohort `CoverCard` presets and custom header images. |
| `PortalModule` | `src/portal/` | `/api/v1/portal` | `PortalJwtGuard` (`aud: "portal"` only) | External read endpoints (`/portal/me`, `/portal/student/overview`, `/portal/guardian/wards`, `/portal/teacher/overview`). |

---

### 1.3 Internal Frontend Architecture Modules (`apps/internal-admin/src/`)

| Layer | Path | Responsibility |
| :--- | :--- | :--- |
| **Constants & Routing** | `src/constant/resources/app-colors.ts`<br>`src/constant/routing/role-menu-registry.ts` | Semantic status badge tokens (`emerald`, `amber`, `sky`, `red`) and fail-closed `StaffRole` sidebar menu configuration. |
| **Core Auth & Transport** | `src/core/transport/api-client.ts`<br>`src/components/AuthProvider.tsx`<br>`src/lib/auth.ts` | Typed `apiFetch` wrapper (single-shot `401` event), `httpOnly` cookie session management, station locks, and debounced SSE listener (`hinthar:sync`). |
| **Feature Mini-Apps** | `src/features/staff-accounts/`<br>`src/features/super-admins/` | BuilderPros-sliced modules (`hooks/`, `screens/`, `services/`) isolating Place 1 Staff/Admin creation from Place 2 Super Admin Vault. |
| **Shared Workspace Components** | `src/components/` | `AdminShell`, `CoverCard`, `ConfirmModal`, `QrScanner`, `InlineRecordsWorkspace`, `TeacherCohortWorkspace`, `DailyHistoryGrid`, `ChangePasswordForm`, and sync store providers. |
| **BFF Proxy Handlers** | `src/app/api/**` | Next.js Route Handlers forwarding `Bearer` tokens from `httpOnly` cookies to `BACKEND_API_URL` (`:8000/api/v1`). |

---

## 2. Screen Lists

### 2.1 Implemented Internal Web Screens (`apps/internal-admin`, `26` Routes)

| Route | Screen Title / Purpose | Allowed Roles | Key Actions |
| :--- | :--- | :--- | :--- |
| `/login` | Staff Sign-In & 6-Digit OTP | Public (unauthenticated) | Email+Password or Google Sign-In → 6-digit email OTP verification. |
| `/` | Admin Hub | `SUPER_ADMIN`, `ADMIN`, `STUDENT_SERVICE_ADMIN`, `ACADEMIC_ADMIN`, `FINANCE_ADMIN`, `STAFF` | Module `CoverCard` launchers, Year/Level student drilldown, quick Student Details & on-demand QR modal, inline record creation. |
| `/academic-setup` | Directory & Academic Setup Hub | `SUPER_ADMIN`, `ADMIN`, `STUDENT_SERVICE_ADMIN`, `ACADEMIC_ADMIN`, `FINANCE_ADMIN` | 5-tab setup workspace (`Students`, `Classes`, `Majors`, `Parents`, `Subjects/Courses`) with cascading Year → Level → Class modals. |
| `/students` | Student Lists | `SUPER_ADMIN`, `ADMIN`, `STUDENT_SERVICE_ADMIN`, `ACADEMIC_ADMIN`, `FINANCE_ADMIN` | `Active \| Frozen \| All` status filter, Year/Level tabs, search, `FROZEN` badges, links to `/students/[id]`. |
| `/students/[id]` | Student Profile | `SUPER_ADMIN`, `ADMIN`, `STUDENT_SERVICE_ADMIN`, `ACADEMIC_ADMIN`, `FINANCE_ADMIN` | Full student record, Guardian info, `FROZEN` badge, `Freeze / Unfreeze` toggle (`ConfirmModal`), downloadable QR ID card PNG, subject timetable, and attendance % breakdown. |
| `/levels` | Academic Levels | `SUPER_ADMIN`, `ADMIN`, `STUDENT_SERVICE_ADMIN`, `ACADEMIC_ADMIN` | Create, sort, edit, and view educational levels (`Year 7–9`, `IGCSE O Level`, `IAL`). |
| `/majors` | Majors | `SUPER_ADMIN`, `ADMIN`, `STUDENT_SERVICE_ADMIN`, `ACADEMIC_ADMIN` | Manage `Major` bundles and linked `Course` lists. |
| `/courses` | Subjects (`Course` Catalog) | `SUPER_ADMIN`, `ADMIN`, `STUDENT_SERVICE_ADMIN`, `ACADEMIC_ADMIN` | Manage the 37 school subjects (`courseCode`, `title`, `level`, soft-delete archive). |
| `/classes` | Classes (`ClassGroup`) | `SUPER_ADMIN`, `ADMIN`, `STUDENT_SERVICE_ADMIN`, `ACADEMIC_ADMIN` | Create/edit classes, room/delivery mode (`IN_PERSON` / `ONLINE`), and student enrollment assignment. |
| `/parents` | Parents & Guardians | `SUPER_ADMIN`, `ADMIN`, `STUDENT_SERVICE_ADMIN` | Create/edit parent profiles and view linked wards. |
| `/academic-year` | Academic Calendar | `SUPER_ADMIN`, `ADMIN`, `ACADEMIC_ADMIN` | Manage `AcademicYear` batches (`K`, `L`, `H`, `IAL`), `Term` dates, year close lock, and class-to-year assignment. |
| `/schedule` | Schedules (7-Day Timetable) | `SUPER_ADMIN`, `ADMIN`, `ACADEMIC_ADMIN` | Dynamic `MON–SUN` color-coded timetable grid, `Current \| Coming \| History & Restore` versioning tabs, substitute teacher sessions, and single-row `[Delete ▾] · [Cancel] [Save ▾]` edit drawer. |
| `/teachers` | Teachers Directory | `SUPER_ADMIN`, `ADMIN`, `ACADEMIC_ADMIN` | Faculty CRUD (`teacherCode`, `fullName`, `specialty`, `hourlyRate`, contact info). |
| `/teacher-timetable` | Teacher Master Timetable | `SUPER_ADMIN`, `ADMIN`, `ACADEMIC_ADMIN` | Per-teacher weekly teaching schedule view across cohorts. |
| `/attendance` | Student Session Attendance | `SUPER_ADMIN`, `ADMIN`, `STUDENT_SERVICE_ADMIN` | Year → Class → Subject (`Course`) drilldown, `Present \| On Leave \| Absent` marking, and student `%` attendance report tab. |
| `/teacher-attendance` | Teacher Session Attendance & Hours | `SUPER_ADMIN`, `ADMIN`, `ACADEMIC_ADMIN` | Per-teacher & cohort session attendance, cover/extra sessions, combined-class deduplication (`K2B + K4 = 1`), and hours/`MMK` summary. |
| `/guide-attendance` | Guide Attendance | `SUPER_ADMIN`, `ADMIN`, `ACADEMIC_ADMIN` | `Guide` directory and daily guide teaching minutes/status log. |
| `/grading` | Exams & Grades | `SUPER_ADMIN`, `ADMIN`, `ACADEMIC_ADMIN` | `GradeSystem` rules, `Exam` creation/locking, and `ExamMark` sheet. |
| `/finance` | Finance Hub *(Frozen Scope)* | `SUPER_ADMIN`, `ADMIN`, `FINANCE_ADMIN` | Launcher cards for **Payroll** (`/payroll`) and **Payment** (`FeeStructure`, `StudentInvoice`, `InvoicePayment`, `SchoolExpense`). |
| `/payroll` | Monthly Teacher Payroll | `SUPER_ADMIN`, `ADMIN`, `FINANCE_ADMIN` | Monthly combined-session teacher pay summary and `PayrollLock`. |
| `/check-in` | Gate Check-In & Scan Ledger | `SUPER_ADMIN`, `ADMIN`, `STUDENT_SERVICE_ADMIN` | Live `Arrived / Leave / Frozen / Missing` KPIs, class roll cards, scan log, manual check-in/medical leave, undo (`ConfirmModal`), and `Save 4:30 PM History`. |
| `/terminal` | Gate QR Entry Kiosk (Station 1) | `GATE_KIOSK` *(station-locked)*, `SUPER_ADMIN`, `ADMIN`, `STUDENT_SERVICE_ADMIN` | Webcam QR scanner (`jsqr`) + manual student code entry queuing `PendingScan`. |
| `/pending` | Reception Verification (Station 2) | `RECEPTION` *(station-locked)*, `SUPER_ADMIN`, `ADMIN`, `STUDENT_SERVICE_ADMIN` | Polls pending scans; **Confirm** commits `CheckIn` + triggers `GATE_ARRIVAL` parent notification; **Dismiss** removes `PendingScan`. |
| `/staff-accounts` | Admin & Operational Staff Accounts | **`SUPER_ADMIN` ONLY** | Place 1 account creation (`ADMIN`, `STUDENT_SERVICE_ADMIN`, `ACADEMIC_ADMIN`, `FINANCE_ADMIN`, `RECEPTION`, `GATE_KIOSK` — no `SUPER_ADMIN`) and compact `⋯` row menu (`Reset Password`, `Activate/Deactivate`). |
| `/profile` | Administrator Profile | All authenticated internal roles | Account ID, email, role badge, session expiry, password change form, and (`SUPER_ADMIN`-only) **Super Admin Vault** launcher card. |
| `/super-admins` | Super Admin Vault | **`SUPER_ADMIN` ONLY** | Place 2 isolated Founder Vault requiring caller's current `SUPER_ADMIN` password + `ConfirmModal` to mint/toggle `SUPER_ADMIN` accounts. |

---

### 2.2 Target External Mobile SuperApp Screens (`apps/external-mobile` — Planned)

| Portal Actor | Planned Mini-App Screens |
| :--- | :--- |
| **`STUDENT`** | Login (Google / Domain Auth), Student Home & Profile, Digital QR ID Card (`checkInToken`), My Subject Timetable, Subject Attendance `%`, Confirmed Exam Timetable & Marks, `ONLINE`-Only Exam Answer Photo Upload, Announcements/Notifications. |
| **`GUARDIAN` (Parent)** | Google Login, Child Switcher, Instant Gate Arrival Push Inbox & Daily Arrival Calendar, Child Profile & Timetable, Exam Timetable & Marks, Events *(Finance screens deferred pending Finance interview)*. |
| **`TEACHER`** | Google Login, Teacher Profile, My Teaching Timetable, My Session Attendance & Hours Summary, Assigned `Course` Student Roster, Post Text Assignments, Enter Assignment & Exam Marks. |

---

## 3. Navigation Lists

### 3.1 Sidebar Navigation (`AdminShell` + `role-menu-registry.ts`)

1. **Core Management Section (`CORE_MENU_REGISTRY`):**
   - `Admin Hub` (`/`)
   - `Directory` (`/academic-setup` — active state also highlights `/levels`, `/courses`, `/majors`, `/students`, `/classes`)
   - `Schedules` (`/schedule`)
   - `Teachers` (`/teachers`)
   - `Student Attendance` (`/attendance`)
   - `Teacher Attendance` (`/teacher-attendance`)
   - `Guide Attendance` (`/guide-attendance`)
   - `Finance` (`/finance`)
     - `↳ Payroll` (`/payroll` — indented sub-item for `SUPER_ADMIN`, `ADMIN`, `FINANCE_ADMIN`)
   - `Exams & Grades` (`/grading`)
   - `Academic Calendar` (`/academic-year`)
   - `Staff Accounts` (`/staff-accounts` — **rendered strictly for `SUPER_ADMIN` only**)
2. **Gate Check-In Section** *(visible to `SUPER_ADMIN`, `ADMIN`, `STUDENT_SERVICE_ADMIN`)*:
   - `Check-In System →` (`/check-in`)
   - `Scanner` (`/terminal`) | `Pending` (`/pending`)
3. **Sidebar Footer:**
   - `Admin Profile` (`/profile`)
   - `Log out` (`POST /api/auth/logout` → `/login`)

### 3.2 Role Station Locks & Post-Login Redirects (`AuthProvider.tsx`)

| Staff Role | Post-Login Home | Station Lock Behavior |
| :--- | :--- | :--- |
| `GATE_KIOSK` | `/terminal` | Locked strictly to `/terminal` (any other URL redirects to `/terminal`). |
| `RECEPTION` | `/pending` | Locked strictly to `/pending` (any other URL redirects to `/pending`). |
| `SUPER_ADMIN` / `ADMIN` / Scoped Admins | `/` | Full navigation across routes permitted by `role-menu-registry.ts` and backend `@Roles(...)`. |
| Unknown / Empty Role | `/login` | Fail-closed: clears session and redirects to `/login`. |

### 3.3 Isolated Two-Place Account Navigation

- **Normal Staff & Admin Flow:** `Sidebar → Staff Accounts (/staff-accounts)`
- **Co-Founder Super Admin Flow:** `Sidebar Footer → Admin Profile (/profile) → Founder Vault Card → Open Vault (/super-admins)`

---

## 4. Attribute Lists (Database Schema — `39` Models & `4` Enums)

Source of truth: `apps/core-backend/prisma/schema.prisma`.

### 4.1 Enums (`4`)

| Enum | Values |
| :--- | :--- |
| `StaffRole` | `SUPER_ADMIN`, `ADMIN`, `STUDENT_SERVICE_ADMIN`, `ACADEMIC_ADMIN`, `FINANCE_ADMIN`, `RECEPTION`, `GATE_KIOSK`, `TEACHER`, `STAFF` |
| `DeliveryMode` | `IN_PERSON`, `ONLINE` |
| `PushPlatform` | `ANDROID`, `IOS`, `WEB` |
| `PushProvider` | `EXPO`, `FCM`, `APNS`, `WEBPUSH` |

---

### 4.2 Identity, Security & Audit Models (`4`)

| Model | Attributes (Columns) | Key Constraints & Notes |
| :--- | :--- | :--- |
| **`StaffUser`** | `id` (`Int PK`), `email` (`String unique`), `passwordHash` (`String`), `name` (`String?`), `fullName` (`String?`), `role` (`StaffRole`), `campusId` (`String? FK -> Campus`), `isActive` (`Boolean`), `createdAt`, `updatedAt` | Internal staff accounts (`admin@hinthar.edu.mm` retired; `kthu00415@gmail.com` = `SUPER_ADMIN`). |
| **`LoginOtp`** | `id` (`cuid PK`), `staffUserId` (`Int`), `codeHash` (`String`), `expiresAt` (`DateTime`), `attempts` (`Int`), `consumedAt` (`DateTime?`), `createdAt` | Single-use 6-digit SHA-256 hashed OTP challenge (`5 min` TTL, max `5` attempts). |
| **`AuditLog`** | `id` (`cuid PK`), `actorId` (`Int?`), `actorEmail` (`String?`), `actorRole` (`String?`), `campusId` (`String?`), `method` (`String`), `path` (`String`), `entity` (`String`), `entityId` (`String?`), `action` (`String`), `payloadJson` (`String?`), `ip` (`String?`), `createdAt` | Append-only mutation audit trail indexed by `(entity, createdAt)` and `(actorId, createdAt)`. |
| **`CardCover`** | `cardKey` (`String PK`), `coverType` (`String`), `value` (`String`), `updatedAt` | Stores preset ID or dataURL cover image per UI card key. |

---

### 4.3 Organization & Curriculum Models (`6`)

| Model | Attributes (Columns) | Key Constraints & Notes |
| :--- | :--- | :--- |
| **`Campus`** | `id` (`cuid PK`), `campusCode` (`String unique`), `name` (`String unique`), `address` (`String?`), `phone` (`String?`), `status` (`String`), `notes` (`String?`), `deletedAt` (`DateTime?`), `createdAt` | Physical campuses (`CMP-SP` Shwe Padauk default, `CMP-SH`, `CMP-YW`). |
| **`AcademicYear`** | `id` (`cuid PK`), `label` (`String unique`), `batchSeries` (`String?`), `startDate` (`String`), `endDate` (`String`), `isCurrent` (`Boolean`), `isClosed` (`Boolean`), `closedAt` (`DateTime?`), `createdAt` | Session/batch container (`isClosed = true` locks year read-only). |
| **`Term`** | `id` (`cuid PK`), `academicYearId` (`String FK -> AcademicYear`), `name` (`String`), `startDate` (`String`), `endDate` (`String`), `deletedAt` (`DateTime?`) | Unique `(academicYearId, name)`, `onDelete: Restrict`. |
| **`AcademicLevel`** | `id` (`cuid PK`), `levelCode` (`String unique`), `title` (`String unique`), `sortOrder` (`Int`), `stage` (`String?`), `createdAt` | Educational stage (`Year 7–9`, `IGCSE O Level`, `IAL`). |
| **`Course`** | `id` (`cuid PK`), `courseCode` (`String unique`), `title` (`String`), `description` (`String?`), `status` (`String`), `levelId` (`String? FK -> AcademicLevel`), `deletedAt` (`DateTime?`), `createdAt` | **Single authoritative Subject table** (`37` live subjects). |
| **`Major`** | `id` (`cuid PK`), `majorCode` (`String unique`), `title` (`String`), `description` (`String?`), `levelId` (`String? FK -> AcademicLevel`), `createdAt` (+ M:N `courses` via `MajorCourses`) | Subject specialization bundle. |

---

### 4.4 Student, Parent & Enrollment Models (`6`)

| Model | Attributes (Columns) | Key Constraints & Notes |
| :--- | :--- | :--- |
| **`Student`** | `id` (`Int PK`), `uniqueCode` (`String unique`), `name` (`String`), `phone` (`String?`), `email` (`String? unique`), `dateOfBirth` (`String?`), `enrollmentDate` (`String?`), `guardianContact` (`String?`), `examCandidateNumber` (`String?`), `academicYear` (`String?`), `academicYearId` (`String? FK`), `levelId` (`String? FK`), `majorId` (`String? FK`), `campusId` (`String? FK`), `className` (`String?`), `checkInToken` (`String unique`), `qrCodeData` (`String?`), `isTokenActive` (`Boolean`), `isFrozen` (`Boolean`), `accountStatus` (`String`), `courseId` (`String? FK`), `parentId` (`String? FK -> Parent`), `createdAt`, `updatedAt`, `deletedAt` (`DateTime?`) (+ M:N `courses` via `StudentCourses`) | Permanent student identity; `qrCodeData` omitted from bulk list payloads (`API-04`); `isFrozen` preserves history while blocking gate check-in. |
| **`Parent`** | `id` (`cuid PK`), `parentCode` (`String unique`), `name` (`String`), `phone` (`String?`), `email` (`String? unique`), `deletedAt` (`DateTime?`), `createdAt` | Guardian profile supporting multiple linked `Student` wards. |
| **`ClassGroup`** | `id` (`cuid PK`), `classCode` (`String unique`), `title` (`String`), `room` (`String?`), `deliveryMode` (`DeliveryMode`), `campusId` (`String? FK`), `status` (`String`), `levelId` (`String? FK`), `courseId` (`String? FK`), `academicYearId` (`String? FK`), `deletedAt` (`DateTime?`), `createdAt` (+ M:N `courses` via `ClassCourses`) | Cohort/class container (`K2B`, `L2B`, `L Online`). |
| **`ClassEnrollment`** | `id` (`cuid PK`), `studentId` (`Int FK -> Student`), `classId` (`String FK -> ClassGroup`), `status` (`String`), `enrolledAt` (`DateTime`), `deletedAt` (`DateTime?`) | Unique `(studentId, classId)`, `onDelete: Restrict`. |
| **`StudentEnrollment`** | `id` (`cuid PK`), `studentId` (`Int FK`), `academicYearId` (`String FK`), `campusId` (`String? FK`), `levelId` (`String? FK`), `classId` (`String? FK`), `majorId` (`String? FK`), `className` (`String?`), `status` (`String`), `enrolledAt` (`DateTime`), `promotedFromId` (`String?`), `notes` (`String?`), `deletedAt` (`DateTime?`), `createdAt`, `updatedAt` | Per-academic-year historical enrollment row (`@@unique([studentId, academicYearId])`, `onDelete: Restrict`). |
| **`StudentSubjectEnrollment`** | `id` (`cuid PK`), `studentId` (`Int FK`), `courseId` (`String FK -> Course`), `classId` (`String? FK`), `academicYearId` (`String FK`), `campusId` (`String? FK`), `effectiveFrom` (`Date`), `effectiveTo` (`Date?`), `status` (`String`), `changedBy` (`String?`), `reason` (`String?`), `deletedAt` (`DateTime?`), `createdAt`, `updatedAt` | Effective-dated per-subject membership supporting mid-term subject switches (`onDelete: Restrict`). |

---

### 4.5 Faculty, Scheduling & 3-Layer Attendance Models (`11`)

| Model | Attributes (Columns) | Key Constraints & Notes |
| :--- | :--- | :--- |
| **`Teacher`** | `id` (`cuid PK`), `teacherCode` (`String unique`), `fullName` (`String`), `name` (`String?`), `phone` (`String?`), `email` (`String?`), `specialty` (`String?`), `hourlyRate` (`Int?`), `status` (`String`), `campusId` (`String? FK`), `deletedAt` (`DateTime?`), `createdAt` | Teaching faculty profile (`41` live teachers). |
| **`Guide`** | `id` (`cuid PK`), `guideCode` (`String unique`), `fullName` (`String`), `phone` (`String?`), `email` (`String?`), `specialty` (`String?`), `hourlyRate` (`Int?`), `status` (`String`), `campusId` (`String? FK`), `deletedAt` (`DateTime?`), `createdAt` | Study/guide staff profile. |
| **`ClassSchedule`** | `id` (`cuid PK`), `classId` (`String FK -> ClassGroup`), `teacherId` (`String? FK`), `dayOfWeek` (`Int`), `startTime` (`String`), `endTime` (`String`), `room` (`String`), `deliveryMode` (`DeliveryMode`), `subject` (`String?`), `effectiveFrom` (`String?`), `effectiveTo` (`String?`), `isActive` (`Boolean`), `status` (`String`), `replacesId` (`String?`), `actionType` (`String`), `confirmedBy` (`String?`), `confirmedAt` (`DateTime?`), `courseId` (`String? FK -> Course`), `campusId` (`String? FK`), `deletedAt` (`DateTime?`), `createdAt` | Versioned weekly slot (`dayOfWeek 1–7`, or `0` for ad-hoc cover containers). |
| **`ScheduleSession`** | `id` (`cuid PK`), `scheduleId` (`String FK -> ClassSchedule`), `date` (`String`), `startTime` (`String`), `endTime` (`String`), `teacherId` (`String? FK`), `actualTeacherId` (`String? FK`), `status` (`String`), `subject` (`String?`), `courseId` (`String?`), `room` (`String?`), `createdAt`, `deletedAt` (`DateTime?`) | Dated period snapshot (`@@unique([scheduleId, date])`, `onDelete: Restrict`). |
| **`PendingScan`** | `id` (`cuid PK`), `studentId` (`Int unique FK -> Student`), `checkInType` (`String`), `scannedAt` (`DateTime`) | Ephemeral Gate Kiosk queue awaiting Reception confirmation. |
| **`CheckIn`** | `id` (`Int PK`), `studentId` (`Int FK -> Student`), `date` (`String`), `checkInType` (`String`), `campusId` (`String? FK`), `timestamp` (`DateTime`), `deletedAt` (`DateTime?`) | Layer 1 daily campus arrival (`@@unique([studentId, date])`, `onDelete: Restrict`). |
| **`DailyArchive`** | `id` (`Int PK`), `date` (`String unique`), `savedAt` (`DateTime`), `totalStudents` (`Int`), `arrivedCount` (`Int`), `medicalLeaveCount` (`Int`), `frozenCount` (`Int`), `missingCount` (`Int`), `snapshotJson` (`String`) | End-of-day 4:30 PM gate roll snapshot. |
| **`StudentSessionAttendance`** | `id` (`cuid PK`), `sessionId` (`String FK -> ScheduleSession`), `studentId` (`Int FK -> Student`), `status` (`String`), `source` (`String`), `note` (`String?`), `markedBy` (`String?`), `markedAt` (`DateTime`), `deletedAt` (`DateTime?`), `importBatchId` (`String? FK`), `sourceRow` (`Int?`) | Layer 2 per-subject attendance (`@@unique([sessionId, studentId])`, `onDelete: Restrict`). |
| **`TeacherSessionAttendance`** | `id` (`cuid PK`), `sessionId` (`String unique FK -> ScheduleSession`), `teacherId` (`String FK -> Teacher`), `status` (`String`), `arrivedAt` (`String?`), `leftAt` (`String?`), `minutesTaught` (`Int?`), `source` (`String`), `note` (`String?`), `markedAt` (`DateTime`), `deletedAt` (`DateTime?`), `importBatchId` (`String? FK`), `sourceRow` (`Int?`) | Layer 3 per-session teacher attendance & `minutesTaught` (`onDelete: Restrict`). |
| **`TeacherAttendance`** | `id` (`cuid PK`), `teacherId` (`String FK -> Teacher`), `date` (`String`), `status` (`String`), `note` (`String?`), `deletedAt` (`DateTime?`), `createdAt` | Daily teacher attendance record (`@@unique([teacherId, date])`). |
| **`GuideAttendance`** | `id` (`cuid PK`), `guideId` (`String FK -> Guide`), `campusId` (`String? FK`), `className` (`String?`), `date` (`String`), `startTime` (`String`), `endTime` (`String`), `minutesTaught` (`Int`), `status` (`String`), `note` (`String?`), `deletedAt` (`DateTime?`), `createdAt` | Guide session hours & attendance (`onDelete: Restrict`). |

---

### 4.6 Exams, Grading, Import, Finance & Mobile Push Models (`12`)

| Model | Attributes (Columns) | Key Constraints & Notes |
| :--- | :--- | :--- |
| **`ImportBatch`** | `id` (`cuid PK`), `type` (`String`), `fileName` (`String?`), `importedBy` (`String?`), `rowCount` (`Int`), `errorCount` (`Int`), `createdAt` | Audit batch header for imported attendance/records. |
| **`GradeSystem`** | `id` (`cuid PK`), `name` (`String`), `levelId` (`String? FK`), `academicYearId` (`String? FK`), `isDefault` (`Boolean`), `deletedAt` (`DateTime?`), `createdAt` | Configurable grading scale header. |
| **`GradeRule`** | `id` (`cuid PK`), `gradeSystemId` (`String FK -> GradeSystem`), `grade` (`String`), `minPct` (`Float`), `maxPct` (`Float`), `gradePoint` (`Float?`) | Percentage-to-letter grade band row. |
| **`Exam`** | `id` (`cuid PK`), `title` (`String`), `academicYearId` (`String? FK`), `campusId` (`String? FK`), `levelId` (`String? FK`), `classId` (`String? FK`), `courseId` (`String? FK -> Course`), `examDate` (`String`), `maxMarks` (`Float`), `isLocked` (`Boolean`), `deletedAt` (`DateTime?`), `createdAt` | Exam schedule & assessment definition. |
| **`ExamMark`** | `id` (`cuid PK`), `examId` (`String FK -> Exam`), `studentId` (`Int FK -> Student`), `obtainedMarks` (`Float`), `gradeLabel` (`String?`), `remark` (`String?`), `enteredBy` (`String?`), `updatedAt` | Student score row (`@@unique([examId, studentId])`, `onDelete: Restrict`). |
| **`FeeStructure`** | `id` (`cuid PK`), `title` (`String`), `amountMmk` (`Int`), `frequency` (`String`), `campusId` (`String? FK`), `academicYearId` (`String? FK`), `levelId` (`String? FK`), `deletedAt` (`DateTime?`), `createdAt` | Fee template in `MMK` *(Finance rules frozen pending interview)*. |
| **`StudentInvoice`** | `id` (`cuid PK`), `invoiceNo` (`String unique`), `studentId` (`Int FK -> Student`), `academicYearId` (`String? FK`), `campusId` (`String? FK`), `title` (`String`), `totalMmk` (`Int`), `paidMmk` (`Int`), `dueDate` (`String?`), `status` (`String`), `notes` (`String?`), `deletedAt` (`DateTime?`), `createdAt`, `updatedAt` | Student billing ledger header (`onDelete: Restrict`). |
| **`InvoicePayment`** | `id` (`cuid PK`), `invoiceId` (`String FK -> StudentInvoice`), `amountMmk` (`Int`), `method` (`String`), `reference` (`String?`), `note` (`String?`), `recordedBy` (`String?`), `paidAt` (`DateTime`) | Append-only payment receipt entry (`onDelete: Restrict`). |
| **`SchoolExpense`** | `id` (`cuid PK`), `month` (`String`), `campusId` (`String? FK`), `category` (`String`), `title` (`String`), `amountMmk` (`Int`), `note` (`String?`), `recordedBy` (`String?`), `spentAt` (`String`), `deletedAt` (`DateTime?`), `createdAt` | Operational school expenditure row. |
| **`PayrollLock`** | `id` (`cuid PK`), `month` (`String`), `campusId` (`String? FK`), `totalMmk` (`Int`), `lockedBy` (`String?`), `note` (`String?`), `isLocked` (`Boolean`), `lockedAt` (`DateTime`) | Monthly payroll immutability lock (`@@unique([month, campusId])`). |
| **`Notification`** | `id` (`cuid PK`), `type` (`String`), `title` (`String`), `body` (`String`), `dataJson` (`String?`), `studentId` (`Int? FK`), `parentId` (`String? FK`), `teacherId` (`String? FK`), `readAt` (`DateTime?`), `createdAt` | In-app & push outbox row (e.g., `GATE_ARRIVAL` on Reception `CheckIn` commit). |
| **`DevicePushToken`** | `id` (`cuid PK`), `token` (`String unique`), `platform` (`PushPlatform`), `provider` (`PushProvider`), `deviceName` (`String?`), `studentId` (`Int? FK`), `parentId` (`String? FK`), `teacherId` (`String? FK`), `isActive` (`Boolean`), `updatedAt`, `createdAt` | Mobile/web push registration token for native `EXPO` / `FCM` / `APNS` alerts. |
