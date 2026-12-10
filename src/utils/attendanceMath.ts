import type {
  AttendanceRecord,
  MonthlyEmployeeSummary,
  OvertimeMode,
  WeeklyOvertimeRow,
  Workplace,
} from '../types/attendance';

/**
 * Menghitung jarak antara dua titik koordinat GPS dalam satuan meter (Rumus Haversine).
 */
export function calculateDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371000; // Radius bumi dalam meter
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function getLocalDateKey(date: Date = new Date()): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function getLocalMonthKey(date: Date = new Date()): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}`;
}

export function formatTimeHHmm(date: Date = new Date()): string {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/**
 * Mengembalikan kunci minggu ISO (contoh: 2026-W50) untuk pengelompokan lembur mingguan.
 */
export function getIsoWeekKey(date: Date = new Date()): string {
  const temp = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = temp.getUTCDay() || 7;
  temp.setUTCDate(temp.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(temp.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((temp.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${temp.getUTCFullYear()}-W${pad2(weekNo)}`;
}

/**
 * Mengembalikan indeks hari dalam minggu (0 = Senin ... 6 = Minggu) dari dateKey YYYY-MM-DD.
 */
export function getDayIndexMonToSun(dateKey: string): number {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const day = dt.getDay(); // 0=Min, 1=Sen, ... 6=Sab
  return day === 0 ? 6 : day - 1;
}

/**
 * Mengembalikan label rentang tanggal Senin-Minggu dari weekKey YYYY-Www.
 */
export function getWeekDateRangeLabel(weekKey: string): string {
  const match = /^(\d{4})-W(\d{2})$/.exec(weekKey);
  if (!match) return weekKey;
  const year = Number(match[1]);
  const week = Number(match[2]);
  const simple = new Date(Date.UTC(year, 0, 1 + (week - 1) * 7));
  const dow = simple.getUTCDay();
  const monday = new Date(simple);
  if (dow <= 4) {
    monday.setUTCDate(simple.getUTCDate() - (dow === 0 ? 6 : dow - 1));
  } else {
    monday.setUTCDate(simple.getUTCDate() + (8 - dow));
  }
  const sunday = new Date(monday);
  sunday.setUTCDate(monday.getUTCDate() + 6);

  const fmt = (d: Date) =>
    `${pad2(d.getUTCDate())}/${pad2(d.getUTCMonth() + 1)}`;
  return `Minggu ${week} (${fmt(monday)} – ${fmt(sunday)} ${sunday.getUTCFullYear()})`;
}

export function parseHHmmToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

export function calculateShiftDurationMinutes(
  shiftStart: string,
  shiftEnd: string
): number {
  const startMin = parseHHmmToMinutes(shiftStart);
  let endMin = parseHHmmToMinutes(shiftEnd);
  if (endMin <= startMin) {
    endMin += 1440;
  }
  return Math.max(0, endMin - startMin);
}

export function addMinutesToHHmm(startHHmm: string, minutesToAdd: number): string {
  const startMin = parseHHmmToMinutes(startHHmm);
  const total = ((startMin + Math.round(minutesToAdd)) % 1440 + 1440) % 1440;
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${pad2(h)}:${pad2(m)}`;
}

export function calculateLateMinutes(
  clockInTimeStr: string,
  shiftStart: string,
  lateGraceMinutes: number
): number {
  const inMin = parseHHmmToMinutes(clockInTimeStr);
  const startMin = parseHHmmToMinutes(shiftStart);
  const diff = inMin - startMin;
  return diff > lateGraceMinutes ? diff : 0;
}

export function calculateOvertimePay(
  overtimeMinutes: number,
  hourlyRate: number,
  mode: OvertimeMode
): number {
  if (overtimeMinutes <= 0 || hourlyRate <= 0) return 0;
  if (mode === 'flat') {
    return Math.round((overtimeMinutes / 60) * hourlyRate);
  }
  // Mode Depnaker: 1 jam pertama = 1.5x, jam berikutnya = 2.0x
  const firstHourMinutes = Math.min(60, overtimeMinutes);
  const extraMinutes = Math.max(0, overtimeMinutes - 60);
  const payFirst = (firstHourMinutes / 60) * hourlyRate * 1.5;
  const payExtra = (extraMinutes / 60) * hourlyRate * 2.0;
  return Math.round(payFirst + payExtra);
}

/**
 * Menghitung durasi kerja, jam reguler, menit lembur, dan estimasi upah lembur saat jam pulang.
 */
export function calculateClockOutMetrics(params: {
  clockInTimeStr: string;
  clockOutTimeStr: string;
  workplace: Pick<
    Workplace,
    'shiftStart' | 'shiftEnd' | 'overtimeThresholdMinutes' | 'overtimeHourlyRate' | 'overtimeMode'
  >;
  employeeHourlyRate?: number;
}): {
  workMinutes: number;
  regularMinutes: number;
  overtimeMinutes: number;
  overtimePay: number;
} {
  const inMin = parseHHmmToMinutes(params.clockInTimeStr);
  let outMin = parseHHmmToMinutes(params.clockOutTimeStr);
  if (outMin < inMin) {
    // Mendukung shift yang melewati tengah malam
    outMin += 1440;
  }
  const workMinutes = Math.max(0, Math.min(1440, outMin - inMin));

  const shiftStartMin = parseHHmmToMinutes(params.workplace.shiftStart);
  let shiftEndMin = parseHHmmToMinutes(params.workplace.shiftEnd);
  if (shiftEndMin <= shiftStartMin) {
    shiftEndMin += 1440;
  }

  // Lembur dihitung jika karyawan bekerja melewati jam pulang standar DAN melampaui durasi jam kerja standar
  const rawAfterShiftEnd = Math.max(0, outMin - shiftEndMin);
  const scheduledShiftDuration = shiftEndMin - shiftStartMin;
  const rawOverDuration = Math.max(0, workMinutes - scheduledShiftDuration);
  const rawOvertime = Math.min(rawAfterShiftEnd, rawOverDuration);

  const overtimeMinutes =
    rawOvertime >= params.workplace.overtimeThresholdMinutes ? Math.min(1440, rawOvertime) : 0;

  const regularMinutes = Math.max(0, workMinutes - overtimeMinutes);
  const rate =
    params.employeeHourlyRate && params.employeeHourlyRate > 0
      ? params.employeeHourlyRate
      : params.workplace.overtimeHourlyRate;

  const overtimePay = calculateOvertimePay(
    overtimeMinutes,
    rate,
    params.workplace.overtimeMode
  );

  return {
    workMinutes,
    regularMinutes,
    overtimeMinutes,
    overtimePay,
  };
}

export function formatMinutesToHoursText(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} mnt`;
  if (m === 0) return `${h} jam`;
  return `${h}j ${m}m`;
}

export function formatMinutesToDecimalHours(minutes: number): string {
  return (minutes / 60).toFixed(2);
}

export function formatRupiah(amount: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(amount);
}

export function formatIndonesianMonth(monthKey: string): string {
  const [y, m] = monthKey.split('-').map(Number);
  if (!y || !m) return monthKey;
  const dt = new Date(y, m - 1, 1);
  return new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric' }).format(dt);
}

export function buildMonthlyRecap(records: AttendanceRecord[]): MonthlyEmployeeSummary[] {
  const map = new Map<string, MonthlyEmployeeSummary>();

  for (const r of records) {
    let row = map.get(r.userId);
    if (!row) {
      row = {
        userId: r.userId,
        employeeName: r.employeeName,
        employeeCode: r.employeeCode,
        department: r.department,
        daysPresent: 0,
        onTimeDays: 0,
        lateDays: 0,
        totalLateMinutes: 0,
        totalWorkMinutes: 0,
        totalRegularMinutes: 0,
        totalOvertimeMinutes: 0,
        totalOvertimePay: 0,
        completedShifts: 0,
      };
      map.set(r.userId, row);
    }

    row.daysPresent += 1;
    if ((r.lateMinutes || 0) > 0) {
      row.lateDays += 1;
      row.totalLateMinutes += r.lateMinutes || 0;
    } else {
      row.onTimeDays += 1;
    }

    if (r.status === 'completed') {
      row.completedShifts += 1;
      row.totalWorkMinutes += r.workMinutes || 0;
      row.totalRegularMinutes += r.regularMinutes || 0;
      row.totalOvertimeMinutes += r.overtimeMinutes || 0;
      row.totalOvertimePay += r.overtimePay || 0;
    }
  }

  return Array.from(map.values()).sort((a, b) =>
    a.employeeName.localeCompare(b.employeeName, 'id')
  );
}

export function buildWeeklyOvertimeRecap(records: AttendanceRecord[]): WeeklyOvertimeRow[] {
  const map = new Map<string, WeeklyOvertimeRow>();

  for (const r of records) {
    const key = `${r.weekKey}__${r.userId}`;
    let row = map.get(key);
    if (!row) {
      row = {
        key,
        weekKey: r.weekKey,
        weekLabel: getWeekDateRangeLabel(r.weekKey),
        userId: r.userId,
        employeeName: r.employeeName,
        employeeCode: r.employeeCode,
        department: r.department,
        dailyOvertimeMinutes: [0, 0, 0, 0, 0, 0, 0],
        totalOvertimeMinutes: 0,
        totalWorkMinutes: 0,
        totalOvertimePay: 0,
        shiftCount: 0,
      };
      map.set(key, row);
    }

    row.shiftCount += 1;
    if (r.status === 'completed') {
      const otMin = r.overtimeMinutes || 0;
      const dayIdx = getDayIndexMonToSun(r.dateKey);
      row.dailyOvertimeMinutes[dayIdx] += otMin;
      row.totalOvertimeMinutes += otMin;
      row.totalWorkMinutes += r.workMinutes || 0;
      row.totalOvertimePay += r.overtimePay || 0;
    }
  }

  return Array.from(map.values()).sort((a, b) => {
    if (a.weekKey !== b.weekKey) return b.weekKey.localeCompare(a.weekKey);
    return a.employeeName.localeCompare(b.employeeName, 'id');
  });
}

export function sanitizeIdSegment(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
}
