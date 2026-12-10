import * as XLSX from 'xlsx';
import type {
  AttendanceRecord,
  MonthlyEmployeeSummary,
  WeeklyOvertimeRow,
} from '../types/attendance';
import {
  formatIndonesianMonth,
  formatMinutesToDecimalHours,
  formatMinutesToHoursText,
} from './attendanceMath';

export function exportAttendanceExcel(params: {
  monthKey: string;
  monthlySummary: MonthlyEmployeeSummary[];
  weeklyOvertime: WeeklyOvertimeRow[];
  dailyRecords: AttendanceRecord[];
  scopeLabel?: string;
}): void {
  const { monthKey, monthlySummary, weeklyOvertime, dailyRecords, scopeLabel } = params;
  const wb = XLSX.utils.book_new();

  // Sheet 1: Rekap Laporan Bulanan
  const monthlyRows = monthlySummary.map((row, index) => ({
    No: index + 1,
    'ID Karyawan': row.employeeCode,
    'Nama Karyawan': row.employeeName,
    Divisi: row.department,
    'Periode Bulan': formatIndonesianMonth(monthKey),
    'Hari Hadir': row.daysPresent,
    'Shift Selesai': row.completedShifts,
    'Tepat Waktu (Hari)': row.onTimeDays,
    'Terlambat (Hari)': row.lateDays,
    'Total Terlambat (Menit)': row.totalLateMinutes,
    'Total Jam Kerja (Jam)': Number(formatMinutesToDecimalHours(row.totalWorkMinutes)),
    'Jam Reguler (Jam)': Number(formatMinutesToDecimalHours(row.totalRegularMinutes)),
    'Total Lembur (Jam)': Number(formatMinutesToDecimalHours(row.totalOvertimeMinutes)),
    'Total Lembur (Format)': formatMinutesToHoursText(row.totalOvertimeMinutes),
    'Estimasi Upah Lembur (Rp)': row.totalOvertimePay,
  }));

  const wsMonthly = XLSX.utils.json_to_sheet(
    monthlyRows.length > 0
      ? monthlyRows
      : [{ Info: `Belum ada data absensi untuk periode ${formatIndonesianMonth(monthKey)}` }]
  );
  wsMonthly['!cols'] = [
    { wch: 5 },
    { wch: 14 },
    { wch: 24 },
    { wch: 16 },
    { wch: 18 },
    { wch: 12 },
    { wch: 13 },
    { wch: 18 },
    { wch: 16 },
    { wch: 22 },
    { wch: 20 },
    { wch: 18 },
    { wch: 18 },
    { wch: 20 },
    { wch: 24 },
  ];
  XLSX.utils.book_append_sheet(wb, wsMonthly, 'Rekap Bulanan');

  // Sheet 2: Rekap Lembur Mingguan
  const weeklyRows = weeklyOvertime.map((row, index) => ({
    No: index + 1,
    'Kode Minggu': row.weekKey,
    'Periode Minggu': row.weekLabel,
    'ID Karyawan': row.employeeCode,
    'Nama Karyawan': row.employeeName,
    Divisi: row.department,
    'Jumlah Shift': row.shiftCount,
    'Sen (Jam)': Number(formatMinutesToDecimalHours(row.dailyOvertimeMinutes[0])),
    'Sel (Jam)': Number(formatMinutesToDecimalHours(row.dailyOvertimeMinutes[1])),
    'Rab (Jam)': Number(formatMinutesToDecimalHours(row.dailyOvertimeMinutes[2])),
    'Kam (Jam)': Number(formatMinutesToDecimalHours(row.dailyOvertimeMinutes[3])),
    'Jum (Jam)': Number(formatMinutesToDecimalHours(row.dailyOvertimeMinutes[4])),
    'Sab (Jam)': Number(formatMinutesToDecimalHours(row.dailyOvertimeMinutes[5])),
    'Min (Jam)': Number(formatMinutesToDecimalHours(row.dailyOvertimeMinutes[6])),
    'Total Lembur (Jam)': Number(formatMinutesToDecimalHours(row.totalOvertimeMinutes)),
    'Upah Lembur Mingguan (Rp)': row.totalOvertimePay,
  }));

  const wsWeekly = XLSX.utils.json_to_sheet(
    weeklyRows.length > 0
      ? weeklyRows
      : [{ Info: `Belum ada data lembur mingguan untuk periode ${monthKey}` }]
  );
  wsWeekly['!cols'] = [
    { wch: 5 },
    { wch: 13 },
    { wch: 30 },
    { wch: 14 },
    { wch: 24 },
    { wch: 16 },
    { wch: 12 },
    { wch: 10 },
    { wch: 10 },
    { wch: 10 },
    { wch: 10 },
    { wch: 10 },
    { wch: 10 },
    { wch: 10 },
    { wch: 18 },
    { wch: 24 },
  ];
  XLSX.utils.book_append_sheet(wb, wsWeekly, 'Lembur Mingguan');

  // Sheet 3: Log Absensi Harian (QR & GPS)
  const sortedDaily = [...dailyRecords].sort((a, b) => b.dateKey.localeCompare(a.dateKey));
  const dailyRows = sortedDaily.map((r, index) => {
    const hasInGps = !(
      r.clockInLat === 0 &&
      r.clockInLng === 0 &&
      !r.clockInGpsValid
    );
    const hasOutGps =
      r.clockOutLat !== undefined &&
      r.clockOutLng !== undefined &&
      !(r.clockOutLat === 0 && r.clockOutLng === 0 && !r.clockOutGpsValid);

    return {
      No: index + 1,
      Tanggal: r.dateKey,
      Minggu: r.weekKey,
      'ID Karyawan': r.employeeCode,
      'Nama Karyawan': r.employeeName,
      Divisi: r.department,
      'Lokasi Kantor': r.workplaceName,
      'Jam Masuk': r.clockInTimeStr,
      'QR Masuk': r.clockInQrVerified ? 'Terverifikasi' : 'Tidak',
      'GPS Masuk': hasInGps
        ? `${r.clockInLat.toFixed(6)}, ${r.clockInLng.toFixed(6)}`
        : 'Tanpa GPS',
      'Jarak Masuk (m)': hasInGps ? r.clockInDistanceMeters : '-',
      'Status Radius Masuk': hasInGps
        ? r.clockInGpsValid
          ? 'Dalam Radius'
          : 'Di Luar Radius'
        : 'Tanpa GPS',
      'Terlambat (Menit)': r.lateMinutes,
      'Jam Pulang': r.clockOutTimeStr || '-',
      'QR Pulang':
        r.status === 'completed'
          ? r.clockOutQrVerified
            ? 'Terverifikasi'
            : 'Tidak'
          : '-',
      'GPS Pulang':
        r.status === 'completed'
          ? hasOutGps && r.clockOutLat !== undefined && r.clockOutLng !== undefined
            ? `${r.clockOutLat.toFixed(6)}, ${r.clockOutLng.toFixed(6)}`
            : 'Tanpa GPS'
          : '-',
      'Jarak Pulang (m)':
        r.status === 'completed'
          ? hasOutGps
            ? (r.clockOutDistanceMeters ?? '-')
            : '-'
          : '-',
      'Status Radius Pulang':
        r.status === 'completed'
          ? hasOutGps
            ? r.clockOutGpsValid
              ? 'Dalam Radius'
              : 'Di Luar Radius'
            : 'Tanpa GPS'
          : '-',
      'Total Kerja (Jam)': r.workMinutes
        ? Number(formatMinutesToDecimalHours(r.workMinutes))
        : 0,
      'Lembur (Jam)': r.overtimeMinutes
        ? Number(formatMinutesToDecimalHours(r.overtimeMinutes))
        : 0,
      'Upah Lembur (Rp)': r.overtimePay || 0,
      Status: r.status === 'completed' ? 'Selesai' : 'Sedang Bekerja',
      Catatan: r.notes || '',
    };
  });

  const wsDaily = XLSX.utils.json_to_sheet(
    dailyRows.length > 0
      ? dailyRows
      : [{ Info: `Belum ada log absensi harian untuk periode ${monthKey}` }]
  );
  wsDaily['!cols'] = [
    { wch: 5 },
    { wch: 12 },
    { wch: 11 },
    { wch: 14 },
    { wch: 22 },
    { wch: 15 },
    { wch: 20 },
    { wch: 11 },
    { wch: 14 },
    { wch: 24 },
    { wch: 15 },
    { wch: 18 },
    { wch: 16 },
    { wch: 11 },
    { wch: 14 },
    { wch: 24 },
    { wch: 15 },
    { wch: 18 },
    { wch: 16 },
    { wch: 14 },
    { wch: 18 },
    { wch: 15 },
    { wch: 25 },
  ];
  XLSX.utils.book_append_sheet(wb, wsDaily, 'Log Harian QR GPS');

  const safeScope = (scopeLabel || 'Semua').replace(/[^a-zA-Z0-9_-]/g, '_');
  const filename = `Laporan_Absensi_Lembur_${monthKey}_${safeScope}.xlsx`;
  XLSX.writeFile(wb, filename);
}
