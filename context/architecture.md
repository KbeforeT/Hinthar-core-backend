# Architecture Context (Backend)

`Hinthar-core-backend` is a modular NestJS 11 + Prisma 6 + PostgreSQL REST API (`/api/v1` global prefix, Swagger at `/api/docs`, port `8000`).

## System Boundary

```text
  hinthar-student-service-admin (Port 3000, Next.js 16 BFF)
               │ HTTP + Bearer JWT (BACKEND_API_URL)
               ▼
  Hinthar-core-backend (Port 8000, NestJS 11 + Prisma 6.19)
               │
               ▼
  PostgreSQL (Port 5433 / hinthar_core)
```

## Module Structure (`src/`)

- `src/prisma/`: Global `PrismaModule` / `PrismaService`.
- `src/common/`: `JwtAuthGuard` (`jose` HS256 + `SERVER_BOOT_ID` check), `RolesGuard` + `@Roles()` decorator, `boot-id.ts`, `toLocalDateString` date helper.
- `src/modules/auth/`: Login, `/auth/me`, password change, admin staff creation.
- `src/modules/students/`: Student CRUD, bulk import, token rotation, freeze toggle (`qrCodeData` omitted from bulk list).
- `src/modules/attendance/`: `PendingScan` queue, `CheckIn` commit, daily roll (`qrCodeData` omitted), record delete/bulk-delete, and `DailyArchive` snapshots.
- `src/student-management/`: Enriched student CRUD (`parent`, `level`, `major`, `course`, `courses`, `enrollments`), `GET /student-management/meta`, `GET /student-management/:id/qr`, and `PATCH /student-management/:id/regenerate-qr`.
- `src/academics/`: Academic years/terms, cohort-subject & cohort-teacher sessions, cover/substitute sessions, `0 / 0.5 / 1` attendance marking, teacher hours/pay, and student reports.
- `src/{levels,majors,courses,classes,parents,teachers,schedules}/`: Core academic setup, faculty directory, and history-safe versioned schedule management.
- `src/card-covers/` & `src/events/`: `CardCover` persistence and `@Sse("events/stream")` + `EventsInterceptor` mutation broadcast.
