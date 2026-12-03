# Davi AI Compliance — Security Rules Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Tenant Isolation**: Every document under `/tenants/{tenantId}/...` can only be read or written by an authenticated, email-verified member whose `/tenants/{tenantId}/members/{request.auth.uid}` record is `ACTIVE` (or the global Super Admin).
2. **No Self-Assigned Privilege Escalation**: A non-admin user cannot create or modify their own `/tenants/{tenantId}/members/{uid}` document to grant themselves `SUPER_ADMIN` or `TENANT_ADMIN`.
3. **Immutable Audit Ledger**: Records in `/tenants/{tenantId}/audit_logs/{logId}` are strictly append-only (`allow update, delete: if false;`) and require `actorUid == request.auth.uid` and server timestamp `request.time`.
4. **Property Scope Enforcement**: `PROPERTY_MANAGER` and `AUDIT_OBSERVER` users can only read/access properties listed in their `accessibleProperties` array (except `TENANT_ADMIN` and `SUPER_ADMIN` who have tenant-wide scope).
5. **HITL Terminal State Locking**: Once a `TracsSubmission` reaches `TRANSMITTED`, a `StatutoryNotice` reaches `ISSUED_SERVED`, or a `HitlEscalation` reaches `APPROVED_SIGNED` / `REJECTED_HALTED`, non-admin operators cannot mutate the record.
6. **Emergency Compliance Lockout**: When the parent tenant organization has `emergencyLockout == true`, non-super-admin writes to operational compliance records are blocked.
7. **Strict Key & Size Bounds**: Every create validates `keys().hasAll(...)` and `keys().hasOnly(...)`; every update validates `affectedKeys().hasOnly(...)`; every string checks `.size() <= MAX`; every ID matches `^[a-zA-Z0-9_\-]+$`.

## 2. "Dirty Dozen" Adversarial Payloads (Must All Return PERMISSION_DENIED)
1. **Unauthenticated Read**: `get /tenants/org_rollero_0182/davi_ai_modules/compliance/properties/prop_denver_01` with `auth: null`.
2. **Unverified Email Spoof**: `get /tenants/org_rollero_0182` with `auth.token.email = "crisis80215@gmail.com"` and `email_verified = false`.
3. **Cross-Tenant Read**: Authenticated member of `org_other_999` reads `/tenants/org_rollero_0182/audit_logs/log_1`.
4. **Self-Promotion to TENANT_ADMIN**: A `PROPERTY_MANAGER` updates `/tenants/org_rollero_0182/members/{ownUid}` changing `role` to `"TENANT_ADMIN"`.
5. **Shadow Field Injection**: Creating a `TenantComplianceFile` with all required fields plus `"isBypassed": true`.
6. **ID Poisoning (1.5KB ID)**: Creating `/tenants/org_rollero_0182/davi_ai_modules/compliance/properties/AAAA...(1500 chars)`.
7. **Audit Log Tampering**: Even a `TENANT_ADMIN` attempting `update` or `delete` on `/tenants/org_rollero_0182/audit_logs/evt_001`.
8. **Client Timestamp Forgery**: Creating an `AuditLogRecord` with `createdAt` set to a past date instead of `request.time`.
9. **Audit Observer Write Attempt**: An `AUDIT_OBSERVER` attempting `create` on `tenant_files`.
10. **Property Manager TRACS Transmission**: A `PROPERTY_MANAGER` attempting `create` or `update` on `tracs_submissions` (RBAC DENY).
11. **Terminal State Overwrite**: A `COMPLIANCE_OFFICER` attempting to modify a `StatutoryNotice` whose existing `status == "ISSUED_SERVED"`.
12. **Blanket List Query Scraping**: A user outside the tenant attempting `list` on `/tenants/org_rollero_0182/davi_ai_modules/compliance/properties/prop_denver_01/tenant_files`.
