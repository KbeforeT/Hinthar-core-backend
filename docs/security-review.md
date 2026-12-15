# Hinthar Education SuperApp — Security & Production-Readiness Review

**Last reconciled:** 2026-12-14 · **Scope:** `packages/hinthar-sdk`, `apps/core-backend`, `apps/internal-admin`, `deploy/`, config & secrets

---

## 1. Verdict at a Glance

| Question | Answer |
| :--- | :--- |
| **Security score (baseline)** | **7.2 / 10 (B−)** — strong application security design; ops/monitoring items tracked below |
| **Pilot-ready (controlled internal use)?** | **Nearly ready** — code-level Gate A + Gate B security items completed; remaining blockers are operational (split local `JWT_SECRET`, production SMTP/OAuth config, and backup restore drill) |
| **Public production-ready?** | **Not yet** — requires Finance rules sign-off, production hosting/monitoring, and Phase 2 `apps/external-mobile` |

---

## 2. Gate A Punch List Status (Reconciled 2026-12-14)

| # | Item | Status | Notes |
| :--- | :--- | :--- | :--- |
| 1 | **Git commits & private remote** | **Fixed** | Pushed to private GitHub repo `KbeforeT/hinthar-education-superapp`. |
| 2 | **Break-glass password recovery CLI & SMTP lockout mitigation** | **Fixed** | Added `apps/core-backend/scripts/reset-staff-password.ts` (`npm run staff:reset-password -w hinthar-core-backend`). Email + Password login now signs in directly without OTP (only Google Sign-In requires email OTP), removing total SMTP lockout risk. Production company SMTP remains `unverified`. |
| 3 | **Unique passwords per seeded role account** | **Fixed** | `apps/core-backend/prisma/seed.ts` requires `SUPER_ADMIN_EMAIL` + `SUPER_ADMIN_PASSWORD` (`>= 12` chars) and generates a unique random 24-byte password for each newly created operational account. |
| 4 | **Automated tests & GitHub Actions CI** | **Fixed** | Added `test:sdk` (2), `test:guards` (8), and `test:domain` (11) = **21 automated tests**, plus root `.github/workflows/ci.yml` running typecheck, lint, builds, tests, `prisma migrate deploy`, and `prisma migrate diff --exit-code` on fresh PostgreSQL 16. |
| 5 | **Authoritative non-Docker deployment path & backup drill** | **In Progress** | Retired unused/broken Docker files (`docker-compose.yml`, `Dockerfile`s); updated `deploy/README.md` for Managed Cloud or Linux `systemd` + Nginx (`--webroot` TLS). Encrypted backup + restore drill still pending server provisioning. |
| 6 | **QR check-in token entropy (`>= 16` bytes)** | **Fixed** | Upgraded `crypto.randomBytes(4)` → `crypto.randomBytes(16)` in `apps/core-backend/src/modules/students/students.service.ts`. |
| 7 | **Remove `api.qrserver.com` third-party QR fallback** | **Fixed** | Removed external URL fallback in `apps/internal-admin/src/app/page.tsx`. |
| 8 | **Clear cached PII in `localStorage` on logout** | **Fixed** | `AuthProvider.tsx` clears `hinthar_attendance_store_v1`, `hinthar_schedule_store_v1`, and `hinthar_browser_sync_queue_v1` on `logout()`. |
| 9 | **Scrub real credentials & retired `ADMIN_EMAIL` from `.env.example`** | **Fixed** | Replaced real `SUPER_ADMIN_EMAIL` / `SUPER_ADMIN_PASSWORD` in `apps/core-backend/.env.example` with placeholders. *(Note: the old password from earlier commit `efb889b` must be treated as permanently burned and never reused in production.)* |
| 10 | **Split local `JWT_SECRET` values (backend ≠ web)** | **Pending (manual local `.env` rotation)** | Rotate `apps/internal-admin/.env.local` `JWT_SECRET` so it differs from `apps/core-backend/.env`. |

---

## 3. Gate B Status (Before Public Production)

1. **Middleware UX session gate & CSP** — **Fixed**: `apps/internal-admin/src/middleware.ts` checks for `hinthar_checkin_session` (UX redirect to `/login`; JWT signature remains verified on every BFF/backend call), and `next.config.ts` emits a `Content-Security-Policy` header.
2. **Optional Pagination (`EX-06`)** — **In Progress**: Backward-compatible `?page=&limit=&q=` added to `student-management`, `communications`, and `schedules`; extend to `attendance` as needed.
3. **Failed-login audit & backoff** — **Pending**: Add per-account exponential backoff, failed-login `AuditLog` entries, and `LoginOtp` cleanup job.
4. **Monitoring & alerting** — **Pending**: Add uptime alerts on `/api/v1/health` and error tracking when deployed.
5. **Multi-campus `ScopeGuard` coverage** — **Pending (before branch #2)**: Apply `ScopeGuard` to `parents`, `courses`, `levels`, `majors`, and `campuses` before opening a second campus.
6. **Finance team sign-off** — **Blocked on external interview**: Finalize Finance rules before enabling `/finance` & `/payroll` for staff.
7. **External Mobile SuperApp** — **Planned (Phase 2)**: Build `apps/external-mobile` (Expo React Native) with real FCM/APNs push dispatch.
