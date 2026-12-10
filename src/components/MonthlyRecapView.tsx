import { useMemo, useState } from 'react';
import {
  Calendar,
  Download,
  FileSpreadsheet,
  Search,
  Trash2,
} from 'lucide-react';
import { deleteDoc, doc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import type { AttendanceRecord } from '../types/attendance';
import {
  buildMonthlyRecap,
  buildWeeklyOvertimeRecap,
  formatIndonesianMonth,
  formatMinutesToDecimalHours,
  formatMinutesToHoursText,
  formatRupiah,
} from '../utils/attendanceMath';
import { exportAttendanceExcel } from '../utils/excelExport';

interface MonthlyRecapViewProps {
  monthKey: string;
  onMonthChange: (newMonth: string) => void;
  records: AttendanceRecord[];
  loading: boolean;
  isAdmin: boolean;
  onDeletedRecord: () => void;
}

export function MonthlyRecapView({
  monthKey,
  onMonthChange,
  records,
  loading,
  isAdmin,
  onDeletedRecord,
}: MonthlyRecapViewProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const [viewMode, setViewMode] = useState<'summary' | 'daily'>('summary');
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const filteredRecords = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return records;
    return records.filter(
      (r) =>
        r.employeeName.toLowerCase().includes(q) ||
        r.employeeCode.toLowerCase().includes(q) ||
        r.department.toLowerCase().includes(q) ||
        r.workplaceName.toLowerCase().includes(q)
    );
  }, [records, searchTerm]);

  const monthlySummary = useMemo(
    () => buildMonthlyRecap(filteredRecords),
    [filteredRecords]
  );

  const weeklyOvertime = useMemo(
    () => buildWeeklyOvertimeRecap(filteredRecords),
    [filteredRecords]
  );

  const totals = useMemo(() => {
    return monthlySummary.reduce(
      (acc, r) => ({
        daysPresent: acc.daysPresent + r.daysPresent,
        lateDays: acc.lateDays + r.lateDays,
        workMinutes: acc.workMinutes + r.totalWorkMinutes,
        overtimeMinutes: acc.overtimeMinutes + r.totalOvertimeMinutes,
        overtimePay: acc.overtimePay + r.totalOvertimePay,
      }),
      { daysPresent: 0, lateDays: 0, workMinutes: 0, overtimeMinutes: 0, overtimePay: 0 }
    );
  }, [monthlySummary]);

  const sortedDaily = useMemo(
    () => [...filteredRecords].sort((a, b) => b.dateKey.localeCompare(a.dateKey)),
    [filteredRecords]
  );

  const handleExport = () => {
    exportAttendanceExcel({
      monthKey,
      monthlySummary,
      weeklyOvertime,
      dailyRecords: filteredRecords,
      scopeLabel: isAdmin ? 'Semua_Karyawan' : 'Pribadi',
    });
  };

  const handleDelete = async (recordId: string) => {
    if (!isAdmin) return;
    setDeletingId(recordId);
    try {
      await deleteDoc(doc(db, 'attendanceRecords', recordId));
      onDeletedRecord();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `attendanceRecords/${recordId}`);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Bar Kontrol & Export Excel */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
            <Calendar className="w-4 h-4 text-slate-500" />
            <input
              type="month"
              value={monthKey}
              onChange={(e) => e.target.value && onMonthChange(e.target.value)}
              aria-label="Pilih bulan laporan"
              className="text-sm font-medium text-slate-900 bg-transparent focus:outline-none font-mono-tabular"
            />
          </div>

          <div className="relative flex-1 min-w-[210px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Cari nama, ID, atau divisi..."
              className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl">
            <button
              type="button"
              onClick={() => setViewMode('summary')}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                viewMode === 'summary'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Ringkasan Bulanan
            </button>
            <button
              type="button"
              onClick={() => setViewMode('daily')}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                viewMode === 'daily'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Log Scan Harian
            </button>
          </div>

          <button
            type="button"
            onClick={handleExport}
            className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 bg-emerald-700 text-white text-xs font-semibold rounded-xl hover:bg-emerald-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Download className="w-4 h-4" />
            <span>Export Excel (.xlsx)</span>
          </button>
        </div>
      </div>

      {/* Ringkasan KPI Bulanan */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <p className="text-xs text-slate-500">Periode Laporan</p>
          <p className="text-lg font-bold text-slate-900 mt-1 truncate">
            {formatIndonesianMonth(monthKey)}
          </p>
          <p className="text-xs text-slate-500 mt-1 font-mono-tabular">
            {monthlySummary.length} karyawan · {totals.daysPresent} kehadiran
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <p className="text-xs text-slate-500">Total Jam Kerja</p>
          <p className="text-2xl font-bold font-mono-tabular text-slate-900 mt-1">
            {formatMinutesToDecimalHours(totals.workMinutes)} jam
          </p>
          <p className="text-xs text-slate-500 mt-1 font-mono-tabular">
            {totals.lateDays} kali terlambat
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <p className="text-xs text-slate-500">Total Jam Lembur</p>
          <p className="text-2xl font-bold font-mono-tabular text-blue-700 mt-1">
            {formatMinutesToDecimalHours(totals.overtimeMinutes)} jam
          </p>
          <p className="text-xs text-slate-500 mt-1 font-mono-tabular">
            {formatMinutesToHoursText(totals.overtimeMinutes)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <p className="text-xs text-slate-500">Estimasi Upah Lembur</p>
          <p className="text-2xl font-bold font-mono-tabular text-emerald-700 mt-1">
            {formatRupiah(totals.overtimePay)}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Otomatis dari jam pulang
          </p>
        </div>
      </div>

      {/* Tabel Data */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 text-blue-700" />
            <h3 className="text-sm font-semibold text-slate-900">
              {viewMode === 'summary'
                ? 'Rekap Absensi & Lembur Bulanan Otomatis'
                : 'Detail Log Scan QR & GPS Harian'}
            </h3>
          </div>
          <span className="text-xs text-slate-500 font-mono-tabular">
            {viewMode === 'summary'
              ? `${monthlySummary.length} baris`
              : `${sortedDaily.length} catatan`}
          </span>
        </div>

        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="h-10 bg-slate-100 rounded-lg animate-pulse" />
            ))}
          </div>
        ) : filteredRecords.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <p className="text-sm font-semibold text-slate-900">
              Belum Ada Data Absensi pada {formatIndonesianMonth(monthKey)}
            </p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Data rekap bulanan akan terhitung otomatis setiap kali karyawan melakukan scan QR jam berangkat dan jam pulang.
            </p>
          </div>
        ) : viewMode === 'summary' ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Karyawan</th>
                  <th className="py-3 px-4">Divisi</th>
                  <th className="py-3 px-4 text-right">Hadir</th>
                  <th className="py-3 px-4 text-right">Tepat Waktu</th>
                  <th className="py-3 px-4 text-right">Terlambat</th>
                  <th className="py-3 px-4 text-right">Jam Kerja</th>
                  <th className="py-3 px-4 text-right">Jam Lembur</th>
                  <th className="py-3 px-4 text-right">Upah Lembur</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {monthlySummary.map((row) => (
                  <tr key={row.userId} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3 px-4">
                      <p className="font-medium text-slate-900">{row.employeeName}</p>
                      <p className="text-xs text-slate-500 font-mono-tabular">
                        {row.employeeCode}
                      </p>
                    </td>
                    <td className="py-3 px-4 text-slate-600">{row.department}</td>
                    <td className="py-3 px-4 text-right font-mono-tabular text-slate-900">
                      {row.daysPresent} hari
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular text-emerald-700">
                      {row.onTimeDays} hari
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular text-amber-700">
                      {row.lateDays} hari ({row.totalLateMinutes}m)
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular text-slate-900">
                      {formatMinutesToDecimalHours(row.totalWorkMinutes)} j
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular font-semibold text-blue-700">
                      {formatMinutesToDecimalHours(row.totalOvertimeMinutes)} j
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular font-semibold text-slate-900">
                      {formatRupiah(row.totalOvertimePay)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Tanggal</th>
                  <th className="py-3 px-4">Karyawan</th>
                  <th className="py-3 px-4">Lokasi Kantor</th>
                  <th className="py-3 px-4">Masuk (QR & GPS)</th>
                  <th className="py-3 px-4">Pulang (QR & GPS)</th>
                  <th className="py-3 px-4 text-right">Kerja</th>
                  <th className="py-3 px-4 text-right">Lembur</th>
                  {isAdmin && <th className="py-3 px-4 text-right">Aksi</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {sortedDaily.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3 px-4 font-mono-tabular text-slate-900 whitespace-nowrap">
                      <div>{r.dateKey}</div>
                      <div className="text-xs text-slate-500">{r.weekKey}</div>
                    </td>
                    <td className="py-3 px-4">
                      <p className="font-medium text-slate-900">{r.employeeName}</p>
                      <p className="text-xs text-slate-500 font-mono-tabular">
                        {r.employeeCode} · {r.department}
                      </p>
                    </td>
                    <td className="py-3 px-4 text-slate-700">{r.workplaceName}</td>
                    <td className="py-3 px-4 font-mono-tabular">
                      <div className="font-semibold text-slate-900">
                        {r.clockInTimeStr}
                        {r.lateMinutes > 0 && (
                          <span className="text-xs font-normal text-amber-700 ml-1.5">
                            (+{r.lateMinutes}m)
                          </span>
                        )}
                      </div>
                      {(() => {
                        const hasInGps = !(
                          r.clockInLat === 0 &&
                          r.clockInLng === 0 &&
                          !r.clockInGpsValid
                        );
                        return (
                          <div className="text-xs text-slate-500">
                            {hasInGps
                              ? `QR OK · ${r.clockInDistanceMeters} m (${r.clockInGpsValid ? 'Valid' : 'Luar Radius'})`
                              : 'QR OK · Tanpa GPS'}
                          </div>
                        );
                      })()}
                    </td>
                    <td className="py-3 px-4 font-mono-tabular">
                      {r.status === 'completed' ? (
                        <>
                          <div className="font-semibold text-slate-900">{r.clockOutTimeStr}</div>
                          {(() => {
                            const hasOutGps =
                              r.clockOutLat !== undefined &&
                              r.clockOutLng !== undefined &&
                              !(
                                r.clockOutLat === 0 &&
                                r.clockOutLng === 0 &&
                                !r.clockOutGpsValid
                              );
                            return (
                              <div className="text-xs text-slate-500">
                                {hasOutGps
                                  ? `QR OK · ${r.clockOutDistanceMeters ?? 0} m (${r.clockOutGpsValid ? 'Valid' : 'Luar Radius'})`
                                  : 'QR OK · Tanpa GPS'}
                              </div>
                            );
                          })()}
                        </>
                      ) : (
                        <span className="text-xs text-amber-700 font-sans font-medium">
                          Sedang Bekerja
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular text-slate-900">
                      {r.workMinutes !== undefined ? formatMinutesToHoursText(r.workMinutes) : '-'}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular">
                      <div className="font-semibold text-blue-700">
                        {r.overtimeMinutes ? formatMinutesToHoursText(r.overtimeMinutes) : '0 mnt'}
                      </div>
                      {r.overtimePay ? (
                        <div className="text-xs text-slate-500">{formatRupiah(r.overtimePay)}</div>
                      ) : null}
                    </td>
                    {isAdmin && (
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          disabled={deletingId === r.id}
                          onClick={() => handleDelete(r.id)}
                          aria-label={`Hapus catatan ${r.employeeName} ${r.dateKey}`}
                          className="p-2 text-slate-400 hover:text-red-600 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
