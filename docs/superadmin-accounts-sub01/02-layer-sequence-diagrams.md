# Sub-Feature 01 — Layer Sequence Diagrams

```mermaid
sequenceDiagram
    actor SA as SUPER_ADMIN (kthu00415@gmail.com)
    participant UI1 as /staff-accounts (Place 1)
    participant UI2 as /super-admins (Place 2 Vault)
    participant API as NestJS AuthController
    participant DB as PostgreSQL (StaffUser + AuditLog)

    SA->>UI1: Submit Create Account (role = ADMIN or RECEPTION)
    UI1->>API: POST /api/v1/auth/staff
    API->>API: Verify @Roles(SUPER_ADMIN) & role != SUPER_ADMIN
    API->>DB: Insert StaffUser + AuditLog (CREATE_STAFF_ACCOUNT)
    API-->>UI1: 201 Created

    SA->>UI2: Submit Create SUPER_ADMIN + currentPassword
    UI2->>API: POST /api/v1/auth/super-admins
    API->>API: Verify @Roles(SUPER_ADMIN) & bcrypt.compare(currentPassword)
    API->>DB: Insert StaffUser(SUPER_ADMIN) + AuditLog (CREATE_SUPER_ADMIN)
    API-->>UI2: 201 Created
```
