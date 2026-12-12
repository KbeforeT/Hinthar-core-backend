# Project Overview (Backend)

## Product

**`Hinthar-core-backend`** is the central NestJS 11 + Prisma 6 + PostgreSQL REST API (`/api/v1`) for the **Hinthar School Platform**, serving the unified **`hinthar-student-service-admin`** Next.js web application (port `3000`).

See [current-state.md](./current-state.md) for what is implemented and verified today, and [vision-road.md](./vision-road.md) for the planned backward roadmap.

## Users and Roles (`StaffRole`)

- **`ADMIN`**: Full access across Gate Check-In, Student Service, Academic Administration, Teachers, and Schedules.
- **`STUDENT_SERVICE_ADMIN`**: Student directory, parent records, and Gate Check-In administration.
- **`ACADEMIC_ADMIN`**: Academic years/terms, curriculum, schedules, teachers, and class/teacher attendance.
- **`FINANCE_ADMIN`**: Scoped for directory/finance operations (Finance module pending requirements).
- **`GATE_KIOSK`**: Locked to Gate Entry Kiosk scanning (`POST /attendance/pending`).
- **`RECEPTION`**: Locked to Reception verification (`GET/DELETE /attendance/pending`, `POST /attendance/commit`).
- **`TEACHER` / `STAFF`**: Scoped roles defined in `StaffRole` for Teacher self-service (planned in Vision Road Phase 3).

## Domain Language

- **Student (`uniqueCode`)**: Enrolled learner identified by a school code (e.g. `HTS-001`) with a unique `checkInToken` and on-demand QR PNG (`qrCodeData`).
- **Cohort / ClassGroup (`classCode`)**: Student class grouping (e.g. `K1`, `L1`) linked to an academic level, academic year, and courses.
- **Academic Level (`levelCode`)**: Educational stage or year group (`IGCSE`, `IAL`, `Year 1`–`Year 9`).
- **Major (`majorCode`) & Course (`courseCode`)**: Academic specialization and subject/curriculum units.
- **Parent / Guardian (`parentCode`)**: Family contact linked to one or more students.
- **Pending Scan (`PendingScan`)**: Gate Kiosk scan waiting for Reception confirmation or dismissal.
- **Check-In (`CheckIn`)**: Daily campus arrival record (`qr`, `manual`, `medical_leave`).
- **Frozen Student (`isFrozen`)**: Account temporarily blocked from QR/manual gate check-in (medical leave allowed).
- **4:30 PM Daily Archive (`DailyArchive`)**: End-of-day gate check-in snapshot (`arrivedCount`, `medicalLeaveCount`, `frozenCount`, `missingCount`, `snapshotJson`).
- **Schedule Slot (`ClassSchedule`) & Session (`ScheduleSession`)**: Recurring weekly timetable entry and date-specific generated teaching session.
- **Session Attendance (`StudentSessionAttendance` / `TeacherSessionAttendance`)**: Per-period attendance (`1` Present, `0.5` Leave, `0` Absent) separate from Gate `CheckIn`.

## Domain Rules

- **O-Level (IGCSE) Fixed Exam Terms**: For `K Batch` / `L Batch`, `Term 1`–`Term 3` represent **Midterm**, **Final**, and **Pearson Exam**.
- **Campus / Building**: `ClassGroup.room` and `ClassSchedule.room` store Campus/Building (`Shwe Padauk Campus`, `Shwe Hinthar Campus`, `Ywama Campus`, `Online`).
- **Gate Check-In vs. Class Attendance**: Campus Gate Check-In (`CheckIn`) tracks daily **campus arrival** only and is separate from **class/session attendance** (`StudentSessionAttendance`), which will reuse `checkInToken` for classroom QR scanning in Vision Road Phase 3.
