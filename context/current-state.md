# Current State (Backend)

Last synchronized: 2026-12-09

Authoritative record of what is implemented, verified, incomplete, or unverified in `Hinthar-core-backend`.

## Database & Seeded Dataset (PostgreSQL on `127.0.0.1:5433` / `hinthar_core`)

- **Migrations**: Single squashed baseline `prisma/migrations/20261212000000_baseline/migration.sql` (33 KB, covers all 38 models plus 3 implicit join tables), followed by `20261212035929_teacher_campus`. `npx prisma migrate status` -> up to date (2 migrations).
- **Fresh-server proof (2026-12-12)**: created an empty `hinthar_deploytest` database, ran `npx prisma migrate deploy`, then `npx prisma migrate diff --from-url <fresh> --to-schema-datamodel prisma/schema.prisma --script` -> `-- This is an empty migration.` The committed migrations reproduce the schema exactly, so a new server no longer starts with a broken database. The temp database was dropped afterwards.
- **Migration-history drift fixed (2026-12-12)**: the local `_prisma_migrations` table still held a finished row for the retired `20261204000000_init` while `prisma/migrations/` held only `20261212000000_baseline`, which blocked `prisma migrate dev` (it proposed a destructive reset). The stale row was deleted (schema already matched, no data touched) instead of resetting the seeded 162-student database.
- **Seeded Staff Accounts (`prisma/seed.ts`)**: `admin@hinthar.edu.mm` (`ADMIN`), `student-service@hinthar.edu.mm` (`STUDENT_SERVICE_ADMIN`), `academic@hinthar.edu.mm` (`ACADEMIC_ADMIN`), `finance@hinthar.edu.mm` (`FINANCE_ADMIN`), `reception@hinthar.edu.mm` (`RECEPTION`), `gate@hinthar.edu.mm` (`GATE_KIOSK`), `teacher@hinthar.edu.mm` (`TEACHER`).
- **Real Shwe Padauk Dataset (`prisma/seed-real.ts`)**:
  - **4 Academic Years + Terms**: `2026-2027 (K Batch)` (`K Series`), `2026-2028 (L Batch)` (`L Series`), `2026-2027 (Class H - Year 7/8/9)` (`H Series`), `2026-2027 (IAL & Language)` (`IAL Series`).
  - **6 Academic Levels**, **37 Courses**, **8 Majors**, **20 Cohorts (`ClassGroup`)** (plus `K2B — Computer Science`; test records `2027-2028 IAL`, `2026-2028 IG O'Level`, `M1`, and duplicate `"O Level"` cleaned up on 2026-12-05). `POST /classes` (`CreateClassDto`) also accepts optional `academicYearId`.
  - **41 Real Teachers**, **162 Students** (including `161` from real dataset + `5 INACTIVE` / frozen), **281 Weekly `ClassSchedule`s**, **528+ `ScheduleSession`s**, **6,590 imported `StudentSessionAttendance` rows**.

## Implemented Behavior

- **Auth (`src/modules/auth/`, `src/common/boot-id.ts`)**: JWT (`jose` HS256, 24h expiry) login, `GET /auth/me`, `POST /auth/change-password`, `POST /auth/staff`, plus `SERVER_BOOT_ID` token claim invalidating stale client sessions on backend restart.
- **RBAC Guards (`src/common/guards/`)**: Every controller (`academics`, `attendance`, `card-covers`, `classes`, `courses`, `events`, `levels`, `majors`, `parents`, `schedules`, `student-management`, `students`, `teachers`) enforces `JwtAuthGuard` + `RolesGuard` with `@Roles(...)`.
- **Students & QR (`src/modules/students/`, `src/student-management/`)**:
  - Bulk list endpoints (`GET /student-management`, `GET /students`, `GET /attendance/roll`) omit `qrCodeData` base64 PNG strings while preserving `checkInToken`.
  - On-demand QR endpoint `GET /student-management/:id/qr` returns/persists `qrCodeData`; `PATCH /student-management/:id/regenerate-qr` and `POST /students/:id/rotate-token` rotate tokens.
- **Attendance (`src/modules/attendance/`)**: Role-scoped `GET/POST/DELETE /attendance/pending`, `POST /attendance/commit`, `GET /attendance/roll`, `DELETE /attendance/records/:id`, `POST /attendance/records/bulk-delete`, `GET /attendance/history`, `POST /attendance/history/archive`.
- **Academics (`src/academics/`)**: Years/terms, cohort subjects/teachers/sessions, cover/substitute sessions (`actualTeacherId`, `dayOfWeek: 0`), `workflowMonth`/`workflowMonthSave`/`workflowSubmit`/`workflowLive` (`PRESENT` = `1`, `LEAVE`/`On Leave` = `0` credit same as `ABSENT`, tracked separately in `leave`), teacher attendance (`null` unmarked default, `LEAVE` = `0` taught minutes / `0` pay, `leaveCount` in summary), combined-cohort teacher deduplication, teacher hours/pay, and student attendance reports. `SchedulesService.getMeta()` also returns `academicYears` from Academic Calendar.
- **Schedule Versioning (`src/schedules/`)**: Added `status` (`ACTIVE` | `PENDING` | `ARCHIVED`), `replacesId`, `actionType` (`CREATE` | `UPDATE` | `DELETE`), `confirmedBy`, and `confirmedAt` on `ClassSchedule`, with `GET /schedules?status=...`, `POST /schedules/stage`, `POST /schedules/:id/stage-update`, `POST /schedules/:id/stage-delete`, `POST /schedules/:id/confirm`, `DELETE /schedules/:id/pending`, and `@Roles(StaffRole.ADMIN)` `POST /schedules/:id/restore`. Restored `Class L1` Tuesday `10:30 – 12:00 Chemistry` (`cmx4c3kuu00j2upwg0pdnwmgr`).
- **Events & Card Covers (`src/events/`, `src/card-covers/`)**: `@Sse("events/stream")` mutation stream (`EventsInterceptor`) and PostgreSQL-persisted `CardCover` presets/images.

## Known Gaps & Risks

1. **No Automated PostgreSQL Backups**: No scheduled `pg_dump` backup script is configured yet (tracked for Vision Road Phase 5).
2. **Hard Deletes Exist**: Student, check-in record, and session delete endpoints permanently remove rows instead of soft-deleting (`deletedAt`).
3. **Manual 4:30 PM Archive Only**: `DailyArchive` currently requires clicking `Save 4:30 PM History` (`POST /attendance/history/archive`); automated 4:30 PM cron archiving is planned in Vision Road Phase 1.
4. **Future Modules Not Implemented**: Finance, Multi-year Enrollments, Class Attendance QR scan endpoint, and Student/Parent/Teacher portals (see [vision-road.md](./vision-road.md)).

## Verification Record

- **2026-12-01**: Live API suites (`10/10` real-data checks + `6/6` cohort-teacher/substitute workflow checks) passed with `ADMIN` JWT (100% Nov 2026 report match against `IG_K_Attendance.xlsx`).
- **2026-12-04 (P0)**: `npx prisma migrate status` up to date; live RBAC check verified `401` unauthenticated, `403` for `GATE_KIOSK`/`RECEPTION` on admin routes, `200` for `RECEPTION` on `/attendance/pending`, and `200` for `ADMIN`.
- **2026-12-05 (P1–P3)**:
  - `npx tsc --noEmit` -> passed (exit `0`).
  - `npx tsc -p tsconfig.build.json` -> passed (exit `0`).
  - `npm run test:smoke` (`scripts/smoke-test.mjs` against `dist/main.js` on port `8099`) -> passed (exit `0`, `162` students verified across `401`, `403`/`200` RBAC, bulk `qrCodeData` omission, `checkInToken` retention, and `/student-management/:id/qr`).

## Update 2026-12-12 (Security & Deployment)

- **Migrations**: single baseline `prisma/migrations/20261212000000_baseline` (the broken `20261204000000_init` is archived). Fresh-DB `migrate deploy` verified with zero drift. Use `prisma migrate dev`, never `db push`.
- **Auth**: password login returns `{ otpRequired, challengeId }`; `POST /auth/verify-otp` issues the JWT (5 min expiry, 5 attempts, single use). Google login skips OTP and requires `GOOGLE_CLIENT_ID`: the GIS ID token is verified locally against Google's JWKS (signature, `iss` ∈ {`https://accounts.google.com`, `accounts.google.com`}, `aud` = `GOOGLE_CLIENT_ID`, `exp`, `email_verified`) and fails closed when `GOOGLE_CLIENT_ID` is unset. `oauth2.googleapis.com/tokeninfo` is no longer called.
- **Unverified / not done**: real SMTP delivery not tested; `ScopeGuard` is still not applied to controllers; `RolesGuard` is not deny-by-default; `body: any` endpoints remain; no automated tests; `cookie-parser` is not installed so the cookie auth path in the guards is inactive; live Google sign-in not yet exercised with a real Google account.

## Verification Record (2026-12-12, Google Sign-In)

- `npx tsc --noEmit` -> passed (exit `0`).
- `npm run build` (`nest build`) -> passed (exit `0`).
- Local JWKS verification compiled and wired; a real Google ID token round-trip and the `GOOGLE_CLIENT_ID` mismatch (`401`) case remain `unverified` until tested live.
- `npm run test:smoke` -> passed (exit `0`, `162` students verified) after `scripts/smoke-test.mjs` was changed to spawn the server with `OTP_ENABLED=false`; the email-OTP login now returns `{ otpRequired, challengeId }` instead of an `accessToken`, which had broken the old script.
- Browser UI login for `kthu00415@gmail.com` -> passed: `/login` → password → OTP screen (`kt*******@gmail.com`) → code from the `[DEV]` backend warning → Admin Hub rendered with the `ADMIN` sidebar. Replaying a consumed code is rejected (single use confirmed).
- `.env` `SMTP_HOST` staged to `smtp-relay.brevo.com` / `587` with `SMTP_USER` and `SMTP_PASS` still empty; until credentials exist the OTP only prints via the non-production `[DEV]` warning, so real email delivery remains `unverified`.
