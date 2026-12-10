# Security Specification & Red Team Audit Plan

## 1. Data Invariants
1. **Identity Integrity**: Every `employees/{employeeUid}` document must belong to `request.auth.uid`, and every `attendanceRecords/{recordId}` created by a regular user must have `userId == request.auth.uid`.
2. **Email Verification Gate**: All authenticated reads and writes require `request.auth != null && request.auth.token.email_verified == true`.
3. **No Self-Assigned Admin Privileges**: Admin status is strictly derived from the bootstrapped admin email (`wigatadigitalprint@gmail.com` with `email_verified == true`) or an existing `/admins/{uid}` marker created by an existing admin. Users cannot elevate their own role or edit `overtimeHourlyRate` on their employee profile.
4. **Relational Workplace Existence**: An `attendanceRecords` document cannot be created unless `workplaces/{workplaceId}` exists and `isActive == true`.
5. **Terminal State Locking**: Once an attendance record reaches `status == 'completed'` (after clock-out), regular employees cannot modify or re-submit it; only admins can make corrections.
6. **PII Protection**: Employee documents (`employees/{uid}`) contain email addresses and hourly rates and can only be read or listed by the owner (`uid == request.auth.uid`) or an Admin.
7. **Temporal Integrity**: `createdAt`, `updatedAt`, `clockInAt` (on create), and `clockOutAt` (on clock-out) must equal `request.time`.

## 2. The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated Write**: Create `attendanceRecords/u1_2026-12-09` with `request.auth == null`.
2. **Unverified Email Write**: Create `employees/u1` with `email_verified: false`.
3. **Identity Spoofing on Attendance**: User `u1` attempts to create `attendanceRecords/u2_2026-12-09` with `userId: "u2"`.
4. **Shadow Field Injection**: Create `attendanceRecords/u1_2026-12-09` with extra ghost field `isAdminApproved: true`.
5. **Self-Service Admin Escalation**: Non-admin user `u1` attempts to write `/admins/u1`.
6. **Self-Service Wage Inflation**: Non-admin user `u1` attempts to update `overtimeHourlyRate` on `/employees/u1`.
7. **ID Poisoning**: Create `/workplaces/` with a 200-char ID containing invalid characters `../../hack`.
8. **Orphaned Attendance Record**: Create attendance referencing non-existent `workplaceId: "ghost_office"`.
9. **State Shortcutting on Create**: Create `attendanceRecords` directly with `status: "completed"` bypassing `clocked_in`.
10. **Post-Completion Tampering**: Non-admin user `u1` updates `overtimeMinutes` after `status == "completed"`.
11. **Client Timestamp Forgery**: Create `attendanceRecords` with backdated `clockInAt` not equal to `request.time`.
12. **Blanket Query Scraping**: Non-admin user `u1` executes `list` on `employees` or `attendanceRecords` without scoping to `userId == u1`.
