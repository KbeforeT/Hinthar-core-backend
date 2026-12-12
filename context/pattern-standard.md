# Pattern Standard — Hinthar SMS

| Field | Value |
| :--- | :--- |
| **Status** | Adopted |
| **Version** | 1.0 |
| **Date** | 2026-12-12 |
| **Scope** | `Hinthar-core-backend` (NestJS 11 + Prisma 6 + PostgreSQL) |
| **Companion** | `hinthar-student-service-admin/context/pattern-standard.md` (frontend rules) |
| **Owner** | Platform / Architecture |
| **Supersedes** | None — this is the first written pattern standard |

This document is normative for **architecture and data patterns**. It does not
replace `context/code-standards.md` (syntax, formatting, naming) or
`context/architecture.md` (current module map). Where they disagree, this
document wins for structural decisions.

---

## 1. Purpose

Hinthar SMS must support Year 7–9, IGCSE O Level (3 terms, 18-month calendar),
and IAL (22 months, board exam sessions, free subject changes) on **one**
platform. Those programmes share a database but not a calendar.

The rules below exist to keep that possible. They are drawn from a review of the
current backend and are written to prevent the four structural problems already
present from spreading into new modules:

1. God services (one 3,005-line service, two concerns fused).
2. Multiple competing sources of truth for the same fact.
3. Calendar facts stored as strings.
4. History destroyed by cascading deletes and missing soft-delete.

A rule is only useful if it can be checked. Every MUST rule in §5 states how to
detect a violation.

---

## 2. Scope and precedence

| Layer | Governed by |
| :--- | :--- |
| Data model, temporal rules, integrity | **This document** |
| Module/service structure | **This document** |
| API contract shape | **This document** |
| Security posture | **This document** |
| TypeScript syntax, naming, imports | `context/code-standards.md` |
| What exists today (runtime truth) | `context/current-state.md` |
| Why a past decision was made | `context/decision-log.md` |
| Target product scope | `context/vision-road.md` |

**Nothing in this document describes current runtime behaviour.** Where the
codebase violates a rule today, the violation is recorded in the Legacy
Exceptions Register (§6) with a remediation target. A rule is not invalid
because the code is non-compliant; the code is non-compliant because the rule
is new.

---

## 3. Normative language

| Term | Meaning |
| :--- | :--- |
| **MUST** | Blocking. A change that violates it is rejected in review. |
| **MUST NOT** | Blocking prohibition. |
| **SHOULD** | Expected default. Deviation requires a written reason in the PR. |
| **MAY** | Optional, at the author's discretion. |

---

## 4. Core principles

| ID | Principle | Consequence if ignored |
| :--- | :--- | :--- |
| **P1** | One fact, one home. Every fact is stored in exactly one table and read from there. | Reports disagree; bugs become unreproducible. |
| **P2** | Time is data, not a string. Dates, times, durations and money use native types. | No range queries, no overlap checks, no cohort model. |
| **P3** | History is append-only. Corrections close an interval; they never overwrite it. | Answering "what did this look like in March?" becomes impossible. |
| **P4** | The past is immutable. Generated records snapshot the context they were created under. | A timetable edit rewrites old attendance. |
| **P5** | Integrity lives in the database. Uniqueness, ranges and non-overlap are constraints, not `if` statements. | Concurrent requests corrupt data. |
| **P6** | One write, one transaction. Multi-step writes validate first, then commit atomically. | Half-written attendance, orphaned sessions, wrong pay. |
| **P7** | Internal ≠ external. Admin console and user portal are separate clients over one API. | Student/parent/teacher data leaks into staff UI. |
| **P8** | Fail closed. Missing configuration, unknown role, or unvalidated token denies access. | A missing env var opens the system. |
| **P9** | Small units. A service, component or function has one reason to change. | Reviews stall, tests are impossible, merges conflict. |
| **P10** | Nothing is deleted if it is referenced. Soft-delete, archive, or restrict. | One delete destroys years of audit data. |

---

## 5. Rules

### 5.1 Data and types (`DAT`)

| ID | Rule | Detect |
| :--- | :--- | :--- |
| **DAT-01** | Dates MUST use `DateTime` (or `@db.Date`), times MUST use `DateTime`/`@db.Time`, and durations MUST be an integer count of a named unit (`minutes`, `months`). String dates and string times MUST NOT be added to new models. | `grep -E 'String.*(Date\|date\|time\|Time)' prisma/schema.prisma` |
| **DAT-02** | Money and rates MUST use `Decimal @db.Decimal(12,2)` (or minor-unit `Int`). `Float` MUST NOT be used for currency. | `grep 'Float' prisma/schema.prisma` |
| **DAT-03** | Closed sets (status, type, kind) MUST be Prisma `enum`, not free `String`. | `grep 'status\s\+String' prisma/schema.prisma` |
| **DAT-04** | Primary keys MUST be one type across the schema (`cuid()` or `Int autoincrement`, not both) so generic audit and routing stay uniform. New models MUST follow the existing majority type. | Inspect `@id` declarations |
| **DAT-05** | Every business table MUST carry `createdAt`, `updatedAt`, and (from Phase 1) `deletedAt`. | Schema review |
| **DAT-06** | Every multi-tenant or multi-campus entity MUST carry `tenantId` / `campusId` and include it in compound unique constraints. A required scope field MUST NOT be optional. | Check `@@unique` includes scope |
| **DAT-07** | Percentages and weights MUST be stored in a single canonical unit (0–100) and validated by `CheckConstraint` where Prisma supports it, or by a DTO validator. | Schema + DTO review |
| **DAT-08** | Timezone MUST be explicit: store UTC instants for events, and store the institution timezone in configuration. Local calendar dates MUST be derived through one helper, never by ad-hoc string formatting. | Review of date helpers |

> **Why DAT-01 is first:** the 18/22-month cohort model is a set of interval
> queries. Intervals cannot be expressed, joined, or constrained on `String`.

### 5.2 Domain modelling (`DOM`)

| ID | Rule | Detect |
| :--- | :--- | :--- |
| **DOM-01** | A curriculum **template** (e.g. `Major`) MUST NOT be readable as a student's current enrolment. Templates are copied into enrolments at assignment time and then never consulted for "what is this student studying". | Search for joins from student queries to template tables |
| **DOM-02** | A student's subject set MUST have exactly one authoritative representation: `StudentSubjectEnrollment(studentId, subjectId, effectiveFrom, effectiveTo)`. No other table may claim to answer "which subjects does this student take". | Grep for `courses` relations on `Student` |
| **DOM-03** | Period-scoped facts MUST be effective-dated (`effectiveFrom`/`effectiveTo` or `validFrom`/`validTo`), with a partial unique index enforcing at most one open row per subject. | Check for partial unique indexes |
| **DOM-04** | Academic containers MUST be `Cohort` (intake) + `TermInstance` (per-cohort terms). A single global "current academic year" flag MUST NOT gate functionality. | Search for `isCurrent`, `activeYear` singletons |
| **DOM-05** | Exam participation MUST be modelled independently of study time (`ExamSession`, `ExamEntry`, `Result`), because board sessions do not align with programme length. | Schema review |
| **DOM-06** | `onDelete: Cascade` MUST NOT be used on any relation whose child is historical evidence (attendance, results, payments, audit, enrolment). Use `Restrict` + soft delete. | `grep 'onDelete: Cascade' prisma/schema.prisma` |
| **DOM-07** | A status change that has business meaning (withdrawal, promotion, substitution) MUST be recorded as a status transition with `changedAt`, `changedBy`, `reason` — not as a silent `update`. | Review of state-changing services |
| **DOM-08** | A due-date or deadline MUST be a property of the rule that owns it (e.g. `ExamSession.entryDeadline`), not a hard-coded constant in a service. | `grep` for date literals in services |

### 5.3 Modules and services (`SVC`)

| ID | Rule | Detect |
| :--- | :--- | :--- |
| **SVC-01** | A service MUST NOT exceed **400 lines** or export more than **12 public methods**. Above that, split by reason to change. | `Get-Content *.service.ts | Measure-Object -Line` |
| **SVC-02** | A controller MUST NOT exceed **200 lines**. Controllers MUST contain no business logic, no Prisma calls, and no data mapping beyond delegating to a DTO. | Line count + `grep 'prisma\.' *.controller.ts` |
| **SVC-03** | A single public method SHOULD NOT exceed **40 lines**. Longer methods MUST be decomposed into named private steps. | Lint/review |
| **SVC-04** | Each Nest module MUST own one aggregate or one use-case family. Cross-module reads MUST go through the owning module's exported service, never through Prisma directly. | Import graph review |
| **SVC-05** | A service MUST NOT be both a CRUD service and a workflow/reporting engine. If `workflow*` / `report*` methods outnumber domain methods, they belong in their own service. | Method-name census |
| **SVC-06** | Multi-step writes MUST be wrapped in one `prisma.$transaction`. A read-then-write that depends on the read MUST be inside the transaction or protected by a unique constraint. | `grep '\$transaction'` vs write-call count |
| **SVC-07** | All external input MUST be typed by a DTO class validated through the global `ValidationPipe`. `@Body() body: any` MUST NOT be used. | `grep 'Body().*: any'` |

### 5.4 API contract (`API`)

| ID | Rule | Detect |
| :--- | :--- | :--- |
| **API-01** | Every endpoint MUST be prefixed `/api/v1` and described in Swagger (`@ApiTags`, DTO types on `@Body`/`@Query`). | Swagger completeness |
| **API-02** | Every controller MUST apply `@UseGuards(JwtAuthGuard, RolesGuard)` and declare `@Roles(...)` at class level unless a documented public endpoint exists. A single missing guard MUST be treated as an incident. | Grep per controller |
| **API-03** | List endpoints MUST support `skip`/`take` (or cursor) and MUST declare a hard maximum page size. No endpoint may return an unbounded collection. | `grep 'findMany'` without `take` |
| **API-04** | Responses MUST NOT include binary blobs (base64 images, file contents) in list payloads. Blobs are served from a dedicated endpoint. | Review payload shape |
| **API-05** | Errors MUST be returned as `{ message, code, details? }` with a stable machine-readable `code`. Business errors MUST NOT be signalled with `200`. | Sample failing requests |
| **API-06** | Mutating endpoints MUST be idempotent where retries are possible (attendance, check-in, payments), enforced by a unique key or upsert. | Review write paths |

### 5.5 Security (`SEC`)

| ID | Rule | Detect |
| :--- | :--- | :--- |
| **SEC-01** | Secrets MUST be read from configuration and MUST fail closed when absent. A literal fallback secret MUST NOT exist in source. | `grep -E 'JWT_SECRET.*\|\|'` |
| **SEC-02** | Identity MUST be one `User` record with many `UserRole` rows. A single `role` column MUST NOT be the only authorization source for new modules. | Schema review |
| **SEC-03** | Every human who can authenticate (student, teacher, parent, staff) MUST have a `User` row. Profiles MAY exist without a user; a user MUST NOT exist without a role. | Schema review |
| **SEC-04** | Access tokens MUST be validated for signature, expiry, issuer, audience and algorithm. Payloads MUST be schema-checked, not cast with `as unknown as`. | Guard review |
| **SEC-05** | A missing or unknown role MUST resolve to **denied**, never to a default privileged role. | `grep 'role.*\|\|.*admin'` |
| **SEC-06** | Tokens MUST NOT appear in URLs or query strings. SSE and websocket auth MUST use a short-lived ticket or a header-capable transport. | `grep 'token=' src` |
| **SEC-07** | Authentication and QR/bulk endpoints MUST be rate-limited. Password hashing MUST use a current cost factor. | Middleware inventory |
| **SEC-08** | Authorization MUST be enforced server-side on every request. Client-side route locks are UX only and MUST NOT be the sole control. | Controller audit |

### 5.6 Testing and verification (`TST`)

| ID | Rule | Detect |
| :--- | :--- | :--- |
| **TST-01** | Every new service MUST ship with unit tests for its pure logic and one integration test per endpoint family. | Test file presence |
| **TST-02** | Time-dependent logic MUST be tested with an injectable clock, not the real clock. | Review |
| **TST-03** | Every schema change MUST add a migration (never `db push` outside local dev) and MUST be reversible or explicitly marked irreversible. | `prisma/migrations` |
| **TST-04** | CI MUST run typecheck, lint, unit tests and migration dry-run before merge. A red pipeline blocks merge. | CI config |
| **TST-05** | A bug fix MUST add a regression test that fails before the fix. | PR review |

### 5.7 Documentation (`DOC`)

| ID | Rule | Detect |
| :--- | :--- | :--- |
| **DOC-01** | A change to a rule in this document MUST bump the version and add a changelog row. | §8 |
| **DOC-02** | A new violation introduced knowingly MUST be registered in §6 with an owner and expiry date. Silent exceptions MUST NOT exist. | §6 |
| **DOC-03** | A structural change MUST update `context/architecture.md` in the same task. | Review |
| **DOC-04** | A decision with lasting consequences MUST be recorded in `context/decision-log.md` with reason and consequences. | Review |

---

## 6. Legacy Exceptions Register

These are known, accepted violations in the current codebase. They are tracked
so they are not mistaken for approved patterns, and so new code does not copy
them. **Expired entries are treated as blocking.**

| ID | Rule | Current violation | Location | Remediation target |
| :--- | :--- | :--- | :--- | :--- |
| EX-01 | DAT-01 | Calendar dates and times stored as `String` | `Student.dateOfBirth/enrollmentDate`, `AcademicYear.startDate/endDate`, `Term.startDate/endDate`, `CheckIn.date`, `ScheduleSession.date`, `ClassSchedule.startTime/endTime`, `TeacherAttendance.date` | Before any cohort/exam work — **must precede P0 temporal feature** |
| EX-02 | DAT-02 | Money stored as `Float` | `Teacher.hourlyRate` | With payroll module |
| EX-03 | DAT-03 | Free-string status fields | `status String @default("ACTIVE")` across 9 models | With the owning module's next change |
| EX-04 | SVC-01 | 3,005-line, 42-method service with a workflow engine inside | `src/academics/academics.service.ts` | Split into Academics / Curriculum / Attendance / Reports / Payroll / Workflow |
| EX-05 | SVC-07 | `@Body() body: any` write endpoints | `academics.controller.ts:31,34,246,251,266`; `schedules.controller.ts:45,50,65,106` | Next touch of each endpoint |
| EX-06 | API-03 | No pagination | all list services (`skip`/`take` appears once in `src/`) | Student + attendance lists first |
| EX-07 | DOM-02 | Four competing representations of student subjects | `Student.courseId`, `Student.courses[]`, `Major.courses[]`, `ClassGroup.courseId/courses[]`, `ClassGroup.classSubjects[]` | Replace with `StudentSubjectEnrollment` |
| EX-08 | DOM-06 | Cascading deletes on history-bearing relations | `ClassEnrollment`, `ClassSchedule`, `ScheduleSession`, `StudentSessionAttendance`, `TeacherSessionAttendance`, `CheckIn` | Phase 1 soft-delete |
| EX-09 | SEC-01 | Literal fallback JWT secrets | `src/common/guards/jwt-auth.guard.ts:36`; `hinthar-student-service-admin/src/lib/auth.ts:8` | Immediate |
| EX-10 | SEC-05 | Missing role defaults to `admin` | `hinthar-student-service-admin/src/lib/auth.ts:25` | Immediate |
| EX-11 | SEC-06 | SSE token in query string | `hinthar-student-service-admin/src/components/AuthProvider.tsx:137` | With realtime refactor |
| EX-12 | TST-01 | No unit/integration tests | repo-wide; only `scripts/smoke-test.mjs` | Continuous |
| EX-13 | DOM-04 | Global `isCurrent` year flag | `AcademicYear.isCurrent` | With Cohort model |

---

## 7. Review checklist

Copy into every PR description. A `NO` on a MUST is a blocking review comment.

```text
DATA
[ ] New fields use native date/time/decimal/enum types            (DAT-01..03)
[ ] New keys follow the existing key type                          (DAT-04)
[ ] New table has createdAt/updatedAt (+deletedAt)                 (DAT-05)
[ ] Tenant/campus scope is required where applicable                (DAT-06)

DOMAIN
[ ] The fact I am storing has exactly one home                     (P1, DOM-02)
[ ] Period-scoped data is effective-dated with a partial unique     (DOM-03)
[ ] I did not add a second way to answer an existing question       (DOM-01/02)
[ ] No cascade delete on history-bearing relations                  (DOM-06)
[ ] Status changes carry actor + reason                            (DOM-07)

SERVICE
[ ] Service ≤ 400 lines / ≤ 12 public methods                      (SVC-01)
[ ] Controller ≤ 200 lines, no business logic                      (SVC-02)
[ ] Method ≤ 40 lines                                              (SVC-03)
[ ] Multi-step write is one $transaction                           (SVC-06)
[ ] Input validated by a DTO, no `any` body                        (SVC-07)

API
[ ] New endpoint has Swagger metadata                              (API-01)
[ ] Guards + @Roles declared                                       (API-02)
[ ] List endpoint paginated with a hard max                        (API-03)
[ ] No blobs in list payloads                                      (API-04)
[ ] Error shape matches the contract                               (API-05)
[ ] Retryable mutation is idempotent                               (API-06)

SECURITY
[ ] No literal secrets or fail-open defaults                       (SEC-01)
[ ] Unknown role denies                                            (SEC-05)
[ ] No token in URL                                                (SEC-06)
[ ] Rate limit on auth/QR/bulk                                     (SEC-07)
[ ] Server-side authorization present                              (SEC-08)

TESTS & DOCS
[ ] Unit + integration test added                                  (TST-01)
[ ] Migration added (no db push)                                   (TST-03)
[ ] architecture.md / decision-log.md updated                      (DOC-03/04)
[ ] Any new exception registered in §6 with owner + expiry         (DOC-02)
```

---

## 8. Enforcement

| Layer | Check | Blocking |
| :--- | :--- | :--- |
| Editor / pre-commit | Prettier, ESLint, `tsc --noEmit` | Yes |
| CI | typecheck, lint, tests, `prisma migrate diff` | Yes |
| CI (custom) | file-length and method-length budget scripts | Yes |
| CI (custom) | `grep` guards for banned patterns (fallback secrets, `body: any`, `onDelete: Cascade` on history tables, unbounded `findMany`) | Yes |
| Review | §7 checklist | Yes |
| Quarterly | §6 register audit — expired exceptions escalate to P0 | Yes |

**Suggested budget script thresholds**

```text
*.service.ts      ≤ 400 lines, ≤ 12 public methods
*.controller.ts   ≤ 200 lines
*.tsx component   ≤ 400 lines
any source file   ≤ 800 lines
public method     ≤ 40 lines
```

---

## Appendix A — Normative summary

**ALWAYS**

- Modular monolith, one module per aggregate; service ≤ 400 lines.
- Native `DateTime` / `Decimal` / `enum`; never `String` dates, never `Float` money.
- Effective-dated rows with a partial unique index for "current".
- Snapshot immutable context onto generated records (timetable → session).
- Validate → single `$transaction` → return; no partial writes.
- BFF proxy; backend token never reaches browser JavaScript.
- DB-level `@@unique`, `CheckConstraint`; `Restrict` deletes on history tables.
- One subject-truth table; templates (`Major`) never become a second truth.
- One `User`, many roles, profiles linked 1:1.
- Paginate every list; hard max page size.

**NEVER**

- Service > 800 lines; component > 400 lines; method > 40 lines.
- `onDelete: Cascade` on anything with attendance / result / payment children.
- Enum-like values as free strings.
- `@Body() body: any`.
- Fallback secrets; missing-role → admin.
- Tokens in query strings.
- `localStorage` as a mutation queue.
- List endpoints without `skip`/`take`.
- `db push` outside local development.
- Silent exceptions to this document.

---

## 9. Change log

| Version | Date | Change | Author |
| :--- | :--- | :--- | :--- |
| 1.0 | 2026-12-12 | Initial standard: 10 principles, 46 rules across 7 areas, legacy exceptions EX-01…EX-13, PR checklist, enforcement budgets. | Architecture review |
