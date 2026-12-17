# Hinthar Education — Shwe Padauk Student Service Process & Traceable Academic Year Record Spec

**Last updated:** 2026-12-15  
**Campus:** Shwe Padauk (`CMP-SP`)  
**Scope:** O Level (IGCSE), A Level (IAL), Language classes, Daily Student Service SOP, and **Detailed (Not Summary-Only) Traceable Academic Year Records**.

---

## 1. Core Requirement: Detailed & Traceable Records (Not Summary-Only)

Every academic year MUST retain **row-level, auditable detail** — never only totals or summary counts — so staff and founders can trace **every event back to who did it, when, and for which class/student/teacher**:

1. **Students (`Student` + `StudentEnrollment` + `StudentSubjectEnrollment`):**
   - Exact placement per academic year, class, level, major, status (`ACTIVE`, `PROMOTED`, `FROZEN`, `WITHDRAWN`), and enrollment date.
   - Exact subject list per academic year (`StudentSubjectEnrollment` with fallback to `Student.courses` for legacy seeded rows).
2. **Student Daily Gate Check-In & Class Attendance:**
   - Every `CheckIn` row (date, time, student, verified by).
   - Every `StudentSessionAttendance` row (`sessionId`, `studentId`, `date`, `startTime–endTime`, `course`, `status`, `note`, `markedBy`, `markedAt`).
3. **Teachers & Session Attendance (Part-Time Payroll Evidence):**
   - Every `ClassSchedule` version (`ACTIVE | PENDING | ARCHIVED`, `effectiveFrom`, `effectiveTo`, `confirmedBy`).
   - Every `ScheduleSession` row (`date`, `startTime`, `endTime`, scheduled `teacherId`, substitute `actualTeacherId`, `subject`, `room`, `status`).
   - Every `TeacherSessionAttendance` row (`status`, `arrivedAt`, `leftAt`, `minutesTaught`, `source`, `note`, `markedAt`).
   - **Combined-Class Rule:** Simultaneous teaching across multiple classes (e.g., `K2B + K4`) deduplicates by `(teacherId, date, startTime, endTime)` as **1 teaching session** for hours and `MMK` payroll.
4. **Exams & Marks:**
   - Every `Exam` (`title`, `academicYearId`, `classId`, `courseId`, `examDate`, `maxMarks`, `isLocked`).
   - Every `ExamMark` (`studentId`, `obtainedMarks`, `gradeLabel`, `remark`, `enteredBy`, `updatedAt`).
5. **Finance & Payments (Append-Only):**
   - Every `FeeStructure`, `StudentInvoice`, and `InvoicePayment` (`amountMmk`, `method`, `reference`, `note`, `recordedBy`, `paidAt`). Never hard-delete posted payments.
6. **Audit Trail & Closed-Year Lock:**
   - Every mutation recorded in `AuditLog` (actor, role, action, entity, before/after).
   - Closing an `AcademicYear` (`isClosed = true`) makes its detail rows **read-only** (`academic-year-lock.util.ts`) while keeping them **100% readable and exportable** forever.
   - Historical business tables use `deletedAt` soft deletes + `onDelete: Restrict`.

---

## 2. Shwe Padauk Programs & Active Intakes

| Program | Course Duration | Intakes / Year | Payment Plan | Current Active Intakes |
| :--- | :--- | :--- | :--- | :--- |
| **O Level (IGCSE)** | **18 months** | **2 / year** (May/Jun, Oct/Nov) | **15-month** monthly plan | **K** *(6+ months in)*, **L** *(started Nov 10)* *(J is at Shwe Bonya)* |
| **A Level (IAL)** | **23 months** | Rolling batches | **Every 4 months** | **D** *(almost complete)*, **E**, **F**, **G** *(started Jul)* |
| **Language** | Per intake | Opens with new intakes | Per course | **German**, **Chinese** *(English planned; French paused)* |

- O Level May/Jun intake aligns with Year 9 students finishing finals in May and joining in June.

---

## 3. Exam Workflows

| Track | Internal School Exams | Official Pearson Edexcel Exams |
| :--- | :--- | :--- |
| **O Level (IGCSE)** | **3 internal exams** (~every 3 months): **Term 1 → Final 1 → Final 2** | **2 sittings / year** (**May/Jun** & **Oct/Nov**). Most students take all **6 subjects** at once; some split (e.g., 4 + 2). |
| **A Level (IAL)** | **No formal school-wide exam** — teachers assess in class (quizzes / class tests) | **3 sittings / year** (**Jan**, **May**, **Oct**). Each subject has ~**6 papers**; students split papers across sittings until all 6 are completed. |

---

## 4. Daily Student Service SOP (Shwe Padauk)

### A. Front Desk & Phone Custody (`08:30 – 16:15`)
- Answer front-desk calls and parent inquiries.
- Collect O Level student phones from **08:30 to 16:15**.
- Release temporarily **only** if a teacher requests them for ICT/research lessons; return permanently after school.

### B. Student Attendance & 3-Day Unexcused Absence Rule
- Track daily gate check-ins and per-session class attendance.
- **Escalation rule:** If a student is **absent 3 days in 1 week without permission/leave from parents**:
  1. Report immediately to the **Manager**.
  2. Contact the **Parent directly** and log a Student Notice (`StudentNotice` notifies both Student & linked Parent).

### C. Part-Time Teacher Attendance & Finance Handover
- Most teachers are **part-time**; every teaching session must be signed/recorded with actual time taught.
- **Advance Leave (`L`):** When a teacher requests leave ahead of time (e.g., on the 15th across 2 classes), pre-mark **`L` (Leave)** on those sessions immediately and record any substitute (`actualTeacherId`).
- **Weekly Check:** Cross-check teacher attendance records with **Finance once every week**.
- **Monthly Cutoff (`25th`):** Finalize and submit teacher attendance to **Finance on the 25th of every month** for payroll calculation.

---

## 5. System Mapping & Roadmap

| Process / Requirement | Status Today | Next Enhancement |
| :--- | :--- | :--- |
| Detailed per-year student/class/teacher/exam/finance schema (`onDelete: Restrict`) | **Implemented** | — |
| Closed-year read-only write lock (`academic-year-lock.util.ts`) | **Implemented** | Enforce on remaining legacy routes if any |
| Student yearly record JSON + PDF (`/students/[id]`) | **Implemented** | Add row-level session attendance list into PDF |
| Full-year archive JSON + PDF (`/academic-year`) | **Implemented** | Expand with full row-level attendance, exam mark, and payment detail tables (not summary-only) |
| **3-Day Unexcused Absence Alert → Parent Notice** | Planned | Auto-flag from `StudentSessionAttendance` (no DB migration needed) |
| **25th-of-Month Teacher Payroll Cutoff Detail Export** | Planned | Exact 26th→25th session-by-session sheet + PDF for Finance |
| **A Level Pearson Paper Sitting Tracker** (Jan/May/Oct) | Planned | Track individual paper sittings across 6-paper subjects |
| **O Level 15-mo / A Level 4-mo Installment Plans** | Pending Finance sign-off | After Finance department interview |
| **Reception Phone Custody Log (`08:30–16:15`)** | Optional / Later | Desk log if Student Service requests digital tracking |
