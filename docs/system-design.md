# Hinthar Education SuperApp — System Architecture & Design Patterns

Last updated: 2026-12-14

> **Purpose of this file (`docs/system-design.md`):** Human-readable architectural blueprint explaining **how the Hinthar SuperApp is structured** and **which design patterns we use (and reject)** across Backend, Web, SDK, and Mobile.
> - For verified runtime status today, see [`../context/current-state.md`](../context/current-state.md).
> - For blocking `MUST` / `MUST NOT` code-review rules, see [`../context/pattern-standard.md`](../context/pattern-standard.md).

---

## 1. High-Level System Architecture (One Core Backend, Two Client Surfaces)

Hinthar Education runs on **one central NestJS + Prisma + PostgreSQL backend** serving **two strictly separated client apps** inside a **single TypeScript Monorepo**:

1. **Core Backend (`apps/core-backend` — NestJS 11 + Prisma 6 + PostgreSQL 16, Port `8000`)**
   - Single source of truth for authentication, RBAC, Shwe Padauk campus scope, curriculum, schedules, 3-layer attendance, exam timetables, notifications, payroll, and audit logs.
2. **Internal Staff Web Console (`apps/internal-admin` — Next.js 16 App Router BFF, Port `3000`, `aud: "internal"`)**
   - Used on office computers/tablets at **Shwe Padauk Campus** (`CMP-SP`) by `SUPER_ADMIN`, `ADMIN`, `STUDENT_SERVICE_ADMIN`, `ACADEMIC_ADMIN`, `FINANCE_ADMIN`, `RECEPTION`, and `GATE_KIOSK`.
   - Never exposes or bundles Student/Parent/Teacher portal pages.
3. **External Mobile SuperApp (`apps/external-mobile` — Target: Expo React Native in TypeScript for Android APK/Play Store & iOS App Store, `aud: "portal"`)**
   - Used on mobile phones by `STUDENT`, `GUARDIAN` (Parent), and `TEACHER`.
   - Stores tokens in encrypted `expo-secure-store`, talks only to `/api/v1/portal/*` + `/api/v1/auth/google`, and receives native KBZPay-style lock-screen push notifications (`Expo` / `FCM` / `APNs`).
4. **Pure Shared TypeScript SDK (`packages/hinthar-sdk` — `@hinthar/sdk`)**
   - Shared role constants, role-hierarchy rules, DTO contracts, and push payload builders with **zero UI or server framework imports**.

```mermaid
flowchart TD
    subgraph Monorepo["Hinthar SuperApp Monorepo"]
        SDK["packages/hinthar-sdk (Pure TypeScript Contracts & Role Authority)"]
        Admin["apps/internal-admin (Next.js 16 Staff Web App — aud: internal)"]
        Mobile["apps/external-mobile (Target: Expo React Native iOS/Android — aud: portal)"]
        API["apps/core-backend (NestJS 11 + Prisma 6 — /api/v1)"]
    end

    Admin -->|"Next.js BFF /api/* (httpOnly cookie + Bearer JWT)"| API
    Mobile -.->|"HTTPS + SecureStore JWT + FCM/APNs Push"| API
    SDK --> Admin
    SDK -.-> Mobile
    SDK --> API

    subgraph BackendPipeline["NestJS Request Pipeline"]
        G["Guards: JwtAuthGuard -> ScopeGuard (CMP-SP) -> RolesGuard"]
        C["Controller (DTO Validation Only)"]
        S["Service ($transaction + Business Rules + AuditLog)"]
        R["Repository (BaseScopedRepository: deletedAt: null + campusId)"]
        DB[("PostgreSQL 16 (hinthar_core)")]
        G --> C --> S --> R --> DB
    end

    API --> G
```

---

## 2. Repository & Folder Organization Pattern (Adapted from `TheFlutterBuilderProsApp`)

Every folder in the monorepo has **one clear job**:

```text
hinthar-superapp/
├── AGENTS.md                        # Entry rules for engineers & AI coding assistants
├── context/                         # Short living truth (updated after EVERY task)
├── docs/                            # Deep architecture blueprints & per-feature specs
│   ├── system-design.md             # <-- THIS DOCUMENT (Architecture & Design Patterns)
│   └── <feature-name-subXX>/        # Feature specs (01-screen-list.md, 02-sequence-diagrams.md)
├── packages/
│   └── hinthar-sdk/                 # Pure TypeScript SDK + import-boundary tests
├── apps/
│   ├── core-backend/                # NestJS 11 + Prisma 6 REST API
│   ├── internal-admin/              # Next.js 16 Staff Web App
│   │   └── src/
│   │       ├── app/                 # Thin route wrappers & /api/* BFF proxies ONLY
│   │       ├── constant/            # resources/ (colors) & routing/ (role-menu-registry)
│   │       ├── core/                # AuthProvider & transport/api-client.ts
│   │       └── features/<mini-app>/ # Isolated Mini-Apps: hooks/, screens/, services/, widgets/
│   └── external-mobile/             # Target Expo React Native SuperApp
└── deploy/                          # Docker Compose, Nginx & PostgreSQL backup scripts
```

---

## 3. Ten Core Design Patterns Used in Hinthar SuperApp

### Pattern 1: Modular Monolith + Layered Dependency Flow (`Controller → Service → Repository → Prisma`)
- **Problem solved:** Prevents 3,000-line "God files" and stops controllers from running raw database queries.
- **How it works:**
  - **Controller:** Validates input with `class-validator` DTOs, applies `@UseGuards(JwtAuthGuard, ScopeGuard, RolesGuard)` and `@Roles(...)`, and delegates to a Service.
  - **Service:** Executes domain rules (Combined-Class payroll deduplication, two-place `SUPER_ADMIN` checks, `prisma.$transaction`, `AuditLog`).
  - **Repository (`BaseScopedRepository`):** Wraps Prisma queries so `deletedAt: null` and campus scope are applied consistently.

### Pattern 2: Pure Domain SDK with Import-Boundary Test (`packages/hinthar-sdk`)
- **Origin:** Adapted from `lib/wallet_sdk/` + `wallet_sdk_import_boundary_test.dart` in `theBuilderPros/TheFlutterBuilderProsApp`.
- **How it works:** `@hinthar/sdk` holds shared TypeScript types, role enums, and role-hierarchy functions. An automated test (`sdk-import-boundary.test.mjs`) fails CI if anyone imports `next`, `react`, `react-native`, `expo`, `@nestjs/*`, or `@prisma/client` inside the SDK, guaranteeing 100% reuse across Backend, Web, and React Native Mobile.

### Pattern 3: Automatic Scope & Active-Record Filtering (`ScopeGuard` + `BaseScopedRepository`)
- **Origin:** Adapted from `InstituteScopedQuerysetMixin` and `StudentManager` in `TareqMonwer/Django-School-Management`.
- **How it works:**
  - Hinthar currently operates in **Shwe Padauk (`CMP-SP`) Default Mode**: `ScopeGuard` automatically resolves `CMP-SP` when a staff account's `campusId` is `null` while keeping `campusId` stamped in PostgreSQL so adding `Shwe Hinthar` or `Ywama` later requires zero schema rewrite.
  - **`Online` is NOT a campus** — online classes (e.g., `L Online`) use `DeliveryMode.ONLINE` inside their host physical campus (`Shwe Padauk`).
  - Active student roll queries exclude `deletedAt != null` and `isFrozen: true` by default.

### Pattern 4: Deny-by-Default RBAC + Two-Place Privilege Isolation (`SUPER_ADMIN`)
- **Problem solved:** Prevents accidental privilege escalation or unauthorized account creation.
- **How it works:**
  - `RolesGuard` denies every request unless `@Roles(...)` explicitly allows the caller's role (`SUPER_ADMIN` satisfies routes allowing `ADMIN`, while `@Roles(StaffRole.SUPER_ADMIN)` rejects regular `ADMIN`s with `403`).
  - **Only `SUPER_ADMIN`** can create or manage internal accounts, split across **two isolated places**:
    1. **Place 1 (`/staff-accounts` → `POST /api/v1/auth/staff`):** Creates `ADMIN` and operational staff. `SUPER_ADMIN` is absent from the UI and rejected (`403`) by the API.
    2. **Place 2 (`/super-admins` inside `/profile` → `POST /api/v1/auth/super-admins`):** Separate Founder Vault requiring the acting `SUPER_ADMIN` to re-enter their `currentPassword` (`bcrypt.compare`) + `ConfirmModal` + `AuditLog`.

### Pattern 5: Audience-Split BFF & Token Isolation (`aud: "internal"` vs. `aud: "portal"`)
- **Problem solved:** Ensures student/parent/teacher tokens can never hit internal admin APIs, and browser JS in `internal-admin` never talks directly to port `8000`.
- **How it works:**
  - `apps/internal-admin` routes all browser requests through Next.js `/api/*` BFF route handlers using `httpOnly` cookies and `apiFetch` (`src/core/transport/api-client.ts`, no `window.fetch` monkey-patching).
  - `JwtAuthGuard` rejects `aud: "portal"` tokens (`401`), and `PortalJwtGuard` rejects non-`"portal"` tokens (`401`).

### Pattern 6: Declarative Fail-Closed Role Menu Registry (`role-menu-registry.ts`)
- **Origin:** Adapted from `MenuService` (`accounts/services/menu.py`) in `TareqMonwer/Django-School-Management`.
- **How it works:** Sidebar items and allowed `StaffRole` lists live in one central config (`src/constant/routing/role-menu-registry.ts`). Unknown or missing roles return `[]` (zero menu items) instead of falling back to `"ADMIN"`.

### Pattern 7: Zero-Loss Data Lifecycle (`deletedAt` + `onDelete: Restrict` + `AuditLog` + `isClosed`)
- **Problem solved:** Protects school attendance, enrollment, and payment evidence from cascading deletes.
- **How it works:**
  - Historical relations (`CheckIn`, `ClassEnrollment`, `ClassSchedule`, `ScheduleSession`, `StudentSessionAttendance`, `TeacherSessionAttendance`, `ExamMark`, `Notification`) use `onDelete: Restrict`.
  - Removals set `deletedAt = new Date()` (or `Student.isFrozen = true`) instead of running SQL `DELETE`.
  - Closed `AcademicYear`s (`isClosed: true`) and locked payroll months (`PayrollLock`) become immutable.

### Pattern 8: Effective-Dated Enrollment & Snapshot Versioning (`Course` Single Subject Truth)
- **Origin:** Subject-workspace concept adapted from `Paper` in `iafthab/kollege`, redesigned with relational integrity.
- **How it works:**
  - **`Course` is the single Subject table** (duplicate `Subject` / `ClassSubject` tables retired).
  - **`StudentEnrollment`** tracks per-year cohort progression without overwriting prior years.
  - **`StudentSubjectEnrollment`** (`effectiveFrom` / `effectiveTo`) tracks mid-term subject switches (e.g., `K2B Math` → `K3 Math`).
  - **`ClassSchedule` Versioning (`ACTIVE | PENDING | ARCHIVED`)** + **`ScheduleSession` Snapshots** ensure changing next week's timetable never alters last month's attendance history.

### Pattern 9: Domain-Specific Deduplication & Staged Workflows
- **Combined-Class Teacher Payroll Rule:** Simultaneous teaching across multiple cohorts (`K2B + K4`) groups by `(teacherId, date, startTime, endTime)` so hours and `MMK` pay count as **1 combined session**, never double-counted.
- **3-Layer Attendance Separation:** (1) Gate QR `PendingScan` → Reception `CheckIn` (campus arrival), (2) `StudentSessionAttendance` (per-subject class attendance), and (3) `TeacherSessionAttendance` & `GuideAttendance` (payroll hours).
- **Two-Track Exam Pattern:**
  - *IGCSE O Level (3 Terms):* Staff drafts Exam Timetable → confirms (`DRAFT → CONFIRMED`) ~1 month before exams → notifies portal users; Teachers record marks.
  - *IAL (22 Months, Pearson Edexcel):* Staff announces Pearson sitting → ready students opt in offline → staff registers sitting entry (`ONLINE`-only exams use Cloudflare R2 presigned uploads for answer photos).

### Pattern 10: Transactional Event & Native Push Outbox (`Notification` + `DevicePushToken`)
- **How it works:** When Reception confirms a student's Gate QR scan (`POST /api/v1/attendance/commit`), the same database `$transaction` that writes `CheckIn` also writes a `Notification(type = "GATE_ARRIVAL")` row for the linked `Parent`, ready for native `DevicePushToken` (`EXPO` / `FCM` / `APNS`) push delivery to Android and iPhone lock screens.

---

## 4. Anti-Patterns Explicitly Rejected From Reference Repos

| Rejected Anti-Pattern | Where We Saw It | Why We Reject It in Hinthar |
| :--- | :--- | :--- |
| Denormalized fee rows storing `student_name` & `classname` as raw strings with no foreign keys | `upendradhamala/School-Management-System` | Breaks payment history when a student changes class or fixes a name typo. Use `FeeStructure → StudentInvoice → InvoicePayment`. |
| Nested arrays of student IDs & marks inside one subject document | `iafthab/kollege_api` | Causes concurrent write overwrites and prevents relational reporting in PostgreSQL. Use join tables (`StudentSubjectEnrollment`, `ExamMark`). |
| Duplicated controller files (`student.php`, `student1.php`, `marksold.php`) | `aisuresh/School-Management-System` | Unmaintainable dead code; use Git history + clean bounded feature folders (`src/features/<mini-app>/`). |
| Saving student exam photo uploads to local VPS container disk | Common junior mistake | Container rebuilds wipe local disk and fill DB volume; use presigned Object Storage (Cloudflare R2) **only** for `ONLINE` exams. |
