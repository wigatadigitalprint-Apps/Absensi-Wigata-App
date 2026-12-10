import { useMemo, useState } from 'react';
import { Calendar, Clock, Download, Search } from 'lucide-react';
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

interface WeeklyOvertimeViewProps {
  monthKey: string;
  onMonthChange: (newMonth: string) => void;
  records: AttendanceRecord[];
  loading: boolean;
  isAdmin: boolean;
}

export function WeeklyOvertimeView({
  monthKey,
  onMonthChange,
  records,
  loading,
  isAdmin,
}: WeeklyOvertimeViewProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedWeek, setSelectedWeek] = useState<string>('all');

  const filteredRecords = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return records.filter((r) => {
      if (selectedWeek !== 'all' && r.weekKey !== selectedWeek) return false;
      if (!q) return true;
      return (
        r.employeeName.toLowerCase().includes(q) ||
        r.employeeCode.toLowerCase().includes(q) ||
        r.department.toLowerCase().includes(q)
      );
    });
  }, [records, searchTerm, selectedWeek]);

  const availableWeeks = useMemo(() => {
    const set = new Set<string>();
    for (const r of records) set.add(r.weekKey);
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [records]);

  const weeklyRows = useMemo(
    () => buildWeeklyOvertimeRecap(filteredRecords),
    [filteredRecords]
  );

  const monthlySummary = useMemo(
    () => buildMonthlyRecap(filteredRecords),
    [filteredRecords]
  );

  const totalWeeklyOvertimeMinutes = useMemo(
    () => weeklyRows.reduce((sum, w) => sum + w.totalOvertimeMinutes, 0),
    [weeklyRows]
  );

  const totalWeeklyOvertimePay = useMemo(
    () => weeklyRows.reduce((sum, w) => sum + w.totalOvertimePay, 0),
    [weeklyRows]
  );

  const handleExport = () => {
    exportAttendanceExcel({
      monthKey,
      monthlySummary,
      weeklyOvertime: weeklyRows,
      dailyRecords: filteredRecords,
      scopeLabel:
        selectedWeek === 'all'
          ? isAdmin
            ? 'Lembur_Mingguan'
            : 'Lembur_Pribadi'
          : `Lembur_${selectedWeek}`,
    });
  };

  return (
    <div className="space-y-6">
      {/* Filter & Export Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
            <Calendar className="w-4 h-4 text-slate-500" />
            <input
              type="month"
              value={monthKey}
              onChange={(e) => {
                if (e.target.value) {
                  setSelectedWeek('all');
                  onMonthChange(e.target.value);
                }
              }}
              aria-label="Pilih bulan rekap lembur"
              className="text-sm font-medium text-slate-900 bg-transparent focus:outline-none font-mono-tabular"
            />
          </div>

          <select
            value={selectedWeek}
            onChange={(e) => setSelectedWeek(e.target.value)}
            aria-label="Filter minggu"
            className="px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-xl text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
          >
            <option value="all">Semua Minggu ({formatIndonesianMonth(monthKey)})</option>
            {availableWeeks.map((wk) => (
              <option key={wk} value={wk}>
                {wk}
              </option>
            ))}
          </select>

          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Cari karyawan atau divisi..."
              className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
          </div>
        </div>

        <button
          type="button"
          onClick={handleExport}
          className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 bg-emerald-700 text-white text-xs font-semibold rounded-xl hover:bg-emerald-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Download className="w-4 h-4" />
          <span>Export Excel Lembur (.xlsx)</span>
        </button>
      </div>

      {/* Ringkasan Lembur Mingguan */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <p className="text-xs text-slate-500">Total Lembur Periode Ini</p>
          <p className="text-2xl font-bold font-mono-tabular text-blue-700 mt-1">
            {formatMinutesToDecimalHours(totalWeeklyOvertimeMinutes)} jam
          </p>
          <p className="text-xs text-slate-500 mt-1 font-mono-tabular">
            {formatMinutesToHoursText(totalWeeklyOvertimeMinutes)}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <p className="text-xs text-slate-500">Total Upah Lembur Mingguan</p>
          <p className="text-2xl font-bold font-mono-tabular text-emerald-700 mt-1">
            {formatRupiah(totalWeeklyOvertimePay)}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Akumulasi seluruh karyawan terpilih
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <p className="text-xs text-slate-500">Rumus Perhitungan Lembur</p>
          <p className="text-sm font-semibold text-slate-900 mt-1.5">
            Otomatis saat Scan Pulang
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Mode Depnaker (1.5x jam ke-1, 2x jam berikutnya) atau Tarif Flat sesuai pengaturan lokasi.
          </p>
        </div>
      </div>

      {/* Tabel Matriks Sen-Min per Minggu */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-blue-700" />
            <h3 className="text-sm font-semibold text-slate-900">
              Rekap Lembur Mingguan per Karyawan (Senin – Minggu)
            </h3>
          </div>
          <span className="text-xs text-slate-500 font-mono-tabular">
            {weeklyRows.length} grup minggu
          </span>
        </div>

        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-10 bg-slate-100 rounded-lg animate-pulse" />
            ))}
          </div>
        ) : weeklyRows.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <p className="text-sm font-semibold text-slate-900">
              Belum Ada Catatan Lembur Mingguan
            </p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Setiap scan pulang yang melewati jam kerja standar akan otomatis dikelompokkan per minggu di tabel ini.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Periode Minggu</th>
                  <th className="py-3 px-4">Karyawan</th>
                  <th className="py-3 px-2 text-right">Sen</th>
                  <th className="py-3 px-2 text-right">Sel</th>
                  <th className="py-3 px-2 text-right">Rab</th>
                  <th className="py-3 px-2 text-right">Kam</th>
                  <th className="py-3 px-2 text-right">Jum</th>
                  <th className="py-3 px-2 text-right">Sab</th>
                  <th className="py-3 px-2 text-right">Min</th>
                  <th className="py-3 px-4 text-right">Total Lembur</th>
                  <th className="py-3 px-4 text-right">Upah Lembur</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {weeklyRows.map((row) => (
                  <tr key={row.key} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3 px-4 whitespace-nowrap">
                      <p className="font-mono-tabular font-semibold text-slate-900 text-xs">
                        {row.weekKey}
                      </p>
                      <p className="text-xs text-slate-500">{row.weekLabel}</p>
                    </td>
                    <td className="py-3 px-4">
                      <p className="font-medium text-slate-900">{row.employeeName}</p>
                      <p className="text-xs text-slate-500 font-mono-tabular">
                        {row.employeeCode} · {row.shiftCount} shift
                      </p>
                    </td>
                    {row.dailyOvertimeMinutes.map((mins, idx) => (
                      <td
                        key={idx}
                        className={`py-3 px-2 text-right font-mono-tabular text-xs ${
                          mins > 0 ? 'font-semibold text-blue-700' : 'text-slate-300'
                        }`}
                      >
                        {mins > 0 ? `${formatMinutesToDecimalHours(mins)}j` : '0'}
                      </td>
                    ))}
                    <td className="py-3 px-4 text-right font-mono-tabular font-semibold text-blue-700 whitespace-nowrap">
                      {formatMinutesToDecimalHours(row.totalOvertimeMinutes)} j
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular font-semibold text-emerald-700 whitespace-nowrap">
                      {formatRupiah(row.totalOvertimePay)}
                    </td>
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
