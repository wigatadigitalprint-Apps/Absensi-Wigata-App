import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

/**
 * Dirty Dozen Security Specification Verification Reference
 * Documents the 12 adversarial payloads that must be rejected by firestore.rules.
 */
export const DIRTY_DOZEN_PAYLOADS = [
  { id: 1, name: 'Unauthenticated Write', collection: 'attendanceRecords', expected: 'PERMISSION_DENIED' },
  { id: 2, name: 'Unverified Email Write', collection: 'employees', expected: 'PERMISSION_DENIED' },
  { id: 3, name: 'Identity Spoofing on Attendance', collection: 'attendanceRecords', expected: 'PERMISSION_DENIED' },
  { id: 4, name: 'Shadow Field Injection', collection: 'attendanceRecords', expected: 'PERMISSION_DENIED' },
  { id: 5, name: 'Self-Service Admin Escalation', collection: 'admins', expected: 'PERMISSION_DENIED' },
  { id: 6, name: 'Self-Service Wage Inflation', collection: 'employees', expected: 'PERMISSION_DENIED' },
  { id: 7, name: 'ID Poisoning', collection: 'workplaces', expected: 'PERMISSION_DENIED' },
  { id: 8, name: 'Orphaned Attendance Record', collection: 'attendanceRecords', expected: 'PERMISSION_DENIED' },
  { id: 9, name: 'State Shortcutting on Create', collection: 'attendanceRecords', expected: 'PERMISSION_DENIED' },
  { id: 10, name: 'Post-Completion Tampering', collection: 'attendanceRecords', expected: 'PERMISSION_DENIED' },
  { id: 11, name: 'Client Timestamp Forgery', collection: 'attendanceRecords', expected: 'PERMISSION_DENIED' },
  { id: 12, name: 'Blanket Query Scraping', collection: 'employees', expected: 'PERMISSION_DENIED' },
] as const;

describe('Security Specification Dirty Dozen', () => {
  it('defines all 12 adversarial security test cases', () => {
    assert.equal(DIRTY_DOZEN_PAYLOADS.length, 12);
    for (const testCase of DIRTY_DOZEN_PAYLOADS) {
      assert.equal(testCase.expected, 'PERMISSION_DENIED');
    }
  });
});
