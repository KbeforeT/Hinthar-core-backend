# Student Database Sheet — Short User Guide

This guide explains how to use the **Student Database Sheet** feature in the Hinthar Education Dashboard (replacing the *"IG - L Student Database"* Google Sheet).

---

## 1. Opening a Batch / Academic Year Sheet

1. Sign in at `http://localhost:3000` and click **Academic Calendar** in the left menu.
2. Choose either **Active & Open Years** or **Closed Academic Years**.
3. Click a batch card (for example, **2026-2028 (L Batch)**).
4. The **Student Database Sheet** opens automatically with the exact same tabs as your Google Sheet:
   - **Students**: Master list across all classes (`No`, `Code`, `Class`, `Student Name`, `Subjects` chips, `Address`, `Remark`, `Status`).
   - **L1, L2A, L2B, L3, L4, L Online**: One tab per class in natural batch order.
   - **Dashboard**: Counts summary by class, status (`Active`, `Frozen`, `Inactive`), and subject.
   - **Subjects (37)** & **Class**: Read-only lookup tabs.

---

## 2. Editing Subjects, Address, and Remarks (Open Years Only)

- **Who can edit**: **Academic Admin** (`ACADEMIC_ADMIN`).
- **Change Subjects (Add / Drop with History)**:
  1. On any student row in an **Open** year, click **Edit / History** next to their subject chips.
  2. Click subjects to add (`✓`) or drop them, pick the **Change Effective Date**, and optionally enter a short note.
  3. Click **Save Subject Changes**.
  4. Dropped subjects are **never deleted** — their old row is closed with an `End Date`, and newly added subjects open a new row with `End Date = Current`. Full history appears at the bottom of the dialog.
- **Edit Class, Address, Remark, or Row Number**:
  - Click **Edit Row** on the right side of the student row and click **Save Row**.

---

## 3. Marking a Student as Inactive (Left School) vs. Frozen

- **Frozen Students** *(unchanged)*: Temporary leave/freeze managed in **Directory** and **Frozen Students**.
- **Mark as Inactive (Left School)** *(separate from Frozen)*:
  - **Who can do this**: **Admin** (`ADMIN` / `SUPER_ADMIN`).
  - In **Directory → Student** or on an **Open Academic Year Sheet**, click **Mark Inactive** on the student row.
  - Enter the **Date Left School** and **Reason for Leaving**, then click **Mark as Inactive**.
  - **What happens**:
    - Hidden from active student lists, gate QR check-in, daily attendance rosters, and new fee invoices.
    - Kept permanently in the database, student history, class sheets (**greyed out** with `Status = Inactive` and their last taken subject chips), and Excel/CSV exports.
  - **Reactivate**:
    - Click the **Inactive** filter toggle in **Directory** (or filter `Inactive Only` on the open class sheet), click **Reactivate**, enter a reason for the audit log, and save.

---

## 4. Importing Your Existing Google Sheet (One-Time Migration)

- **Who can import**: **Admin** (`ADMIN` / `SUPER_ADMIN`) on an **Open** academic year.
1. Open the target batch (e.g. **2026-2028 (L Batch)**) and click **Import Sheet**.
2. Upload your Google Sheet export (`.xlsx` or `.csv`) or paste CSV rows.
3. Click **1. Preview Import (Dry Run)**:
   - Existing students are matched permanently by **Code (`HTL-xxx`)** or **Student Name** (never duplicated across years).
   - The **Subjects** cell is split by comma into real Subject rows.
   - Any unknown subjects, missing classes, or duplicate rows are highlighted in red/amber **before** anything is saved.
4. Once `Errors = 0`, click **2. Confirm & Save Import**.

---

## 5. Exporting to Excel (`.xlsx`) and Class CSV

- **Full Batch Workbook**: Click **Export to Excel (.xlsx)** on any Open or Closed year to download a formatted Excel workbook with dark-blue headers and white bold text containing `Students`, `L1..L Online`, `Subjects`, `Class`, and `Dashboard` tabs (including the `Status` column so Inactive students are never lost).
- **Single Class Export**: Click a class tab (such as **L1**), then click **Export L1 (.xlsx)** or **L1 CSV**.

---

## 6. Closing an Academic Year (Permanent Read-Only Snapshot)

- **Who can close a year**: **Academic Admin (`ACADEMIC_ADMIN`) only**.
1. Open the batch and click **Close Year**.
2. Review the confirmation dialog listing every class, student enrollment, and subject history count that will become **permanently read-only**.
   - If today is before the batch's scheduled **End Date**, an **Early Close Warning** appears and requires ticking the confirmation box plus entering a mandatory reason.
3. Click **Close Year Permanently**.
4. **Strict Immutability**:
   - The system snapshots every student's class, final subjects, subject history, status, address, guardian, and remark for that year.
   - Closed years appear under **Closed Academic Years** and cannot be reopened or edited by anyone (enforced in the UI, backend API, and PostgreSQL database triggers).
   - Updating a student's address, status, or subjects in a future batch will **never** alter a closed year's archive.
