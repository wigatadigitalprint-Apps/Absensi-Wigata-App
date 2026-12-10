import type { Timestamp } from 'firebase/firestore';

export type OvertimeMode = 'depnaker' | 'flat';
export type AttendanceStatus = 'clocked_in' | 'completed';

export const VALIDATION_LIMITS = {
  ID_REGEX: /^[a-zA-Z0-9_-]+$/,
  TIME_REGEX: /^([01][0-9]|2[0-3]):[0-5][0-9]$/,
  DATE_KEY_REGEX: /^\d{4}-\d{2}-\d{2}$/,
  MONTH_KEY_REGEX: /^\d{4}-\d{2}$/,
  WEEK_KEY_REGEX: /^\d{4}-W\d{2}$/,
  NAME_MAX: 120,
  ADDRESS_MAX: 240,
  CODE_MAX: 40,
  DEPARTMENT_MAX: 80,
  POSITION_MAX: 80,
  QR_TOKEN_MIN: 6,
  QR_TOKEN_MAX: 64,
  NOTES_MAX: 300,
  DEFAULT_OVERTIME_RATE: 25000,
} as const;

export interface EmployeeProfile {
  uid: string;
  fullName: string;
  email: string;
  employeeCode: string;
  department: string;
  position: string;
  overtimeHourlyRate: number;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface EmployeeDirectoryEntry {
  id: string;
  fullName: string;
  email: string;
  employeeCode: string;
  department: string;
  position: string;
  overtimeHourlyRate: number;
  status: 'invited' | 'active';
  linkedUid: string;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Workplace {
  id: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  qrToken: string;
  shiftStart: string; // HH:mm
  shiftEnd: string;   // HH:mm
  lateGraceMinutes: number;
  overtimeThresholdMinutes: number;
  overtimeHourlyRate: number;
  overtimeMode: OvertimeMode;
  requireGpsRadius: boolean;
  isActive: boolean;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface AttendanceRecord {
  id: string;
  userId: string;
  employeeName: string;
  employeeCode: string;
  department: string;
  workplaceId: string;
  workplaceName: string;
  dateKey: string;  // YYYY-MM-DD
  monthKey: string; // YYYY-MM
  weekKey: string;  // YYYY-Www
  status: AttendanceStatus;
  clockInAt?: Timestamp;
  clockInTimeStr: string;
  clockInLat: number;
  clockInLng: number;
  clockInAccuracyMeters: number;
  clockInDistanceMeters: number;
  clockInGpsValid: boolean;
  clockInQrVerified: boolean;
  lateMinutes: number;
  clockOutAt?: Timestamp;
  clockOutTimeStr?: string;
  clockOutLat?: number;
  clockOutLng?: number;
  clockOutAccuracyMeters?: number;
  clockOutDistanceMeters?: number;
  clockOutGpsValid?: boolean;
  clockOutQrVerified?: boolean;
  workMinutes?: number;
  regularMinutes?: number;
  overtimeMinutes?: number;
  overtimePay?: number;
  notes: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface GpsPositionState {
  latitude: number;
  longitude: number;
  accuracy: number;
  timestamp: number;
}

export interface MonthlyEmployeeSummary {
  userId: string;
  employeeName: string;
  employeeCode: string;
  department: string;
  daysPresent: number;
  onTimeDays: number;
  lateDays: number;
  totalLateMinutes: number;
  totalWorkMinutes: number;
  totalRegularMinutes: number;
  totalOvertimeMinutes: number;
  totalOvertimePay: number;
  completedShifts: number;
}

export interface WeeklyOvertimeRow {
  key: string;
  weekKey: string;
  weekLabel: string;
  userId: string;
  employeeName: string;
  employeeCode: string;
  department: string;
  dailyOvertimeMinutes: [number, number, number, number, number, number, number]; // Mon..Sun
  totalOvertimeMinutes: number;
  totalWorkMinutes: number;
  totalOvertimePay: number;
  shiftCount: number;
}
