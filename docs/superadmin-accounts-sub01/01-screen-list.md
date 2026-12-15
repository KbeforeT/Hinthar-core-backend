# Sub-Feature 01 — Super Admin Two-Place Account Governance

## Screen List

1. **`/staff-accounts` (`StaffAccountsScreen`)**
   - **Location:** Sidebar (`Staff Accounts` — visible **only** to `SUPER_ADMIN`).
   - **Purpose:** Create, reset password, and activate/deactivate `ADMIN` and operational staff (`STUDENT_SERVICE_ADMIN`, `ACADEMIC_ADMIN`, `FINANCE_ADMIN`, `RECEPTION`, `GATE_KIOSK`) for Shwe Padauk Campus.
   - **Hard Guard:** `SUPER_ADMIN` is never listed or selectable on this screen.

2. **`/super-admins` (`SuperAdminsVaultScreen`)**
   - **Location:** Separate Founder Vault launcher inside `/profile` (visible **only** to `SUPER_ADMIN`).
   - **Purpose:** View registered `SUPER_ADMIN` accounts and mint a new `SUPER_ADMIN` only after entering the caller's current `SUPER_ADMIN` password + `ConfirmModal`.
