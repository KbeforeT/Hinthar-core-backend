# Hinthar Education SuperApp — Product Scope & Specification

Last updated: 2026-12-14  
Campus Scope: **Shwe Padauk Campus (`CMP-SP`)** first (database ready for multi-campus expansion)

---

## Delivery Strategy

This product ships in **two clear phases**, sharing one backend (`apps/core-backend`) and one pure TypeScript SDK (`packages/hinthar-sdk`):

1. **Phase 1 — Internal Users (`apps/internal-admin` Web Console)**  
   For office staff, school admins, reception, and gate kiosks.
2. **Phase 2 — External Users (`apps/external-mobile` Expo React Native SuperApp)**  
   For **Students**, **Teachers**, and **Parents (`GUARDIAN`)** with native lock-screen push notifications.

> Planned/target items in Phase 2 and pending Finance items are strictly separated from implemented runtime truth in [current-state.md](../context/current-state.md).

---

## Phase 1 — Internal Users (`apps/internal-admin` + `apps/core-backend`)

**Target Roles:** `SUPER_ADMIN`, `ADMIN`, `STUDENT_SERVICE_ADMIN`, `ACADEMIC_ADMIN`, `FINANCE_ADMIN`, `RECEPTION`, `GATE_KIOSK`

### 1.1 Implemented Core Scope
- **Identity & Governance**
  - Exclusive `SUPER_ADMIN` account management split across two separate routes: `/staff-accounts` (for `ADMIN` & operational staff; never `SUPER_ADMIN`) and `/super-admins` (with current-password re-verification + `AuditLog`).
  - `admin@hinthar.edu.mm` permanently retired.
  - Password + 6-digit email OTP and Google Sign-In (local JWKS) + 6-digit email OTP.
  - Break-glass CLI (`npm run staff:reset-password -w hinthar-core-backend`).
- **Directory & Zero-Loss Records**
  - Students (`Active | Frozen | All` filter + preserved history + `FROZEN` profile badge), Parents, Teachers, Classes, Courses (`37` subjects), Enrollments.
  - Soft-delete (`deletedAt`) and `onDelete: Restrict` across historical evidence tables.
- **Timetables & Dated Sessions**
  - 7-day weekly schedules with versioning (`Current | Coming | History`).
  - `Generate Sessions` turning weekly rules into dated `ScheduleSession` records (skip-duplicates).
  - Substitute teacher assignment and single-day cancellation.
- **Gate QR Check-In & Attendance**
  - Gate Kiosk QR scan → Reception confirmation → `GATE_ARRIVAL` notification saved in PostgreSQL.
  - Student, Teacher, and Guide attendance tracking.
- **Communications (Student Service)**
  - **Event Announcements** (`/communications`): `DRAFT → PUBLISHED`, scoped by `ALL_CAMPUS | LEVEL | CLASS` and `STUDENT | PARENT | TEACHER` target roles.
  - **Direct Student Notices** (`/communications` + inside `/students/[id]`): `SENT → ACKNOWLEDGED → RESOLVED`, **always notifies both Student and linked Parent**.
  - Strictly owned by `STUDENT_SERVICE_ADMIN` (plus `ADMIN` / `SUPER_ADMIN`); **`TEACHER` cannot send**.
  - Delivery stored in PostgreSQL (`Notification`) until Phase 2 mobile push activates.
- **Combined-Class Teacher Payroll Deduplication**
  - Simultaneous teaching across multiple classes (e.g., `K2B + K4`) counts as **1 teaching session** for hours and `MMK` payroll.
- **Engineering & CI**
  - Private monorepo `KbeforeT/hinthar-education-superapp`.
  - GitHub Actions CI (`.github/workflows/ci.yml`) running `test:sdk`, `typecheck`, `lint`, `build`, `test:guards`, and fresh PostgreSQL 16 migration checks.

### 1.2 Phase 1 Hardening (Complete BEFORE Phase 2 Mobile Build)
- [ ] **Rotate / Revoke lost Student QR Card** button (without freezing the student).
- [ ] **Global API Pagination & Search (`EX-06`)** across list endpoints (`students`, `attendance`, `sessions`, `audit-logs`).
- [ ] **OpenAPI / Swagger Docs (`@nestjs/swagger`)** enabled on `apps/core-backend` for clean mobile API integration.
- [ ] **Per-Module Automated Tests** covering attendance, schedules, communications, and payroll deduplication.

---

## Phase 2 — External Users (`apps/external-mobile`, Expo React Native)

**Target Roles:** `TEACHER`, `STUDENT`, `PARENT` (`GUARDIAN`)  
**Auth:** Separate `aud: "portal"` JWT stored in `SecureStore` (blocked from all internal staff routes).  
**Push:** Native `EXPO` / `FCM` / `APNs` notifications via `DevicePushToken` and `Notification`.

### 2.1 Teacher Mini-App
- Profile, assigned courses, weekly timetable, and own attendance/hours summary.
- Student roster for assigned courses.
- **Exam Marks:** Teachers can enter **and edit** student exam marks for their assigned courses (every edit recorded in `AuditLog` for traceability).
- Post text assignments.
- Receive school Event Announcements *(cannot send Announcements or Student Notices)*.

### 2.2 Student Mini-App
- Profile, digital QR ID card, and per-course attendance %.
- Confirmed O-Level Exam Timetable & Pearson exam announcements.
- View exam marks entered by teachers.
- Upload answer-sheet photos **only** for `ONLINE` exams (Cloudflare R2).
- Receive Event Announcements and Direct Student Notices.

### 2.3 Parent Mini-App
- Child profile & weekly timetable.
- **Live lock-screen push notification** when child's Gate QR is confirmed + daily arrival calendar.
- Child attendance %, exam marks, Event Announcements, and Direct Student Notices.

---

## Out of Scope / Pending External Input

- **Multi-campus UI** (`Shwe Hinthar`, `Ywama`) — backend schema ready, UI deferred until branch #2 opens.
- **Finance billing, scholarships, installments & KPay workflows** — frozen pending interview with Hinthar's Finance department.
- **Email/SMS blast for announcements & notices** — PostgreSQL-only in Phase 1; native push in Phase 2.
