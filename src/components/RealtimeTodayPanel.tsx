import { useMemo } from 'react';
import { CheckCircle2, Clock, MapPin, Radio, Users } from 'lucide-react';
import type { AttendanceRecord, EmployeeDirectoryEntry, EmployeeProfile } from '../types/attendance';
import { formatMinutesToHoursText } from '../utils/attendanceMath';

interface RealtimeTodayPanelProps {
  todayRecords: AttendanceRecord[];
  allEmployees: EmployeeProfile[];
  directoryEntries: EmployeeDirectoryEntry[];
  todayDateKey: string;
}

export function RealtimeTodayPanel({
  todayRecords,
  allEmployees,
  directoryEntries,
  todayDateKey,
}: RealtimeTodayPanelProps) {
  const totalKnownEmployees = useMemo(() => {
    const emails = new Set<string>();
    for (const e of allEmployees) emails.add(e.email.toLowerCase());
    for (const d of directoryEntries) emails.add(d.email.toLowerCase());
    return Math.max(emails.size, todayRecords.length);
  }, [allEmployees, directoryEntries, todayRecords.length]);

  const stats = useMemo(() => {
    let working = 0;
    let completed = 0;
    let late = 0;
    for (const r of todayRecords) {
      if (r.status === 'clocked_in') working += 1;
      if (r.status === 'completed') completed += 1;
      if ((r.lateMinutes || 0) > 0) late += 1;
    }
    return { working, completed, late, present: todayRecords.length };
  }, [todayRecords]);

  const sortedRecords = useMemo(
    () =>
      [...todayRecords].sort((a, b) =>
        (b.clockInTimeStr || '').localeCompare(a.clockInTimeStr || '')
      ),
    [todayRecords]
  );

  return (
    <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Radio className="w-4 h-4 text-emerald-600" />
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Pantauan Kehadiran Hari Ini (Realtime)
            </h3>
            <p className="text-xs text-slate-500 font-mono-tabular">
              {todayDateKey} · Sinkronisasi otomatis saat karyawan scan QR
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs font-mono-tabular">
          <span className="text-slate-700">
            Hadir: <strong className="text-slate-900">{stats.present}</strong>/{totalKnownEmployees}
          </span>
          <span className="text-blue-700">
            Sedang Bekerja: <strong>{stats.working}</strong>
          </span>
          <span className="text-emerald-700">
            Sudah Pulang: <strong>{stats.completed}</strong>
          </span>
          <span className="text-amber-700">
            Terlambat: <strong>{stats.late}</strong>
          </span>
        </div>
      </div>

      {sortedRecords.length === 0 ? (
        <div className="p-8 text-center space-y-1.5">
          <Users className="w-8 h-8 text-slate-300 mx-auto" />
          <p className="text-sm font-medium text-slate-800">
            Belum ada karyawan yang scan absen hari ini
          </p>
          <p className="text-xs text-slate-500">
            Data akan muncul otomatis secara realtime begitu karyawan melakukan scan QR masuk atau pulang.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
                <th className="py-2.5 px-4">Karyawan</th>
                <th className="py-2.5 px-4">Lokasi & GPS</th>
                <th className="py-2.5 px-4">Jam Masuk</th>
                <th className="py-2.5 px-4">Jam Pulang</th>
                <th className="py-2.5 px-4 text-right">Status & Lembur</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {sortedRecords.map((r) => (
                <tr key={r.id} className="hover:bg-slate-50/70 transition-colors">
                  <td className="py-2.5 px-4">
                    <p className="font-medium text-slate-900">{r.employeeName}</p>
                    <p className="text-xs text-slate-500 font-mono-tabular">
                      {r.employeeCode} · {r.department}
                    </p>
                  </td>
                  <td className="py-2.5 px-4 text-xs text-slate-600">
                    <p className="font-medium text-slate-800">{r.workplaceName}</p>
                    {(() => {
                      const hasInGps = !(
                        r.clockInLat === 0 &&
                        r.clockInLng === 0 &&
                        !r.clockInGpsValid
                      );
                      return (
                        <p className="font-mono-tabular flex items-center gap-1 text-slate-500 mt-0.5">
                          <MapPin className="w-3 h-3 shrink-0" />
                          <span>
                            {hasInGps
                              ? `${r.clockInDistanceMeters} m (${r.clockInGpsValid ? 'Valid' : 'Luar Radius'})`
                              : 'Tanpa GPS'}
                          </span>
                        </p>
                      );
                    })()}
                  </td>
                  <td className="py-2.5 px-4 font-mono-tabular">
                    <span className="font-semibold text-slate-900">{r.clockInTimeStr}</span>
                    {r.lateMinutes > 0 && (
                      <span className="block text-xs text-amber-700">
                        Telat {r.lateMinutes} mnt
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 px-4 font-mono-tabular">
                    {r.status === 'completed' ? (
                      <span className="font-semibold text-slate-900">{r.clockOutTimeStr}</span>
                    ) : (
                      <span className="text-xs text-slate-400">--:--</span>
                    )}
                  </td>
                  <td className="py-2.5 px-4 text-right">
                    {r.status === 'completed' ? (
                      <div className="inline-flex flex-col items-end">
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Selesai</span>
                        </span>
                        <span className="text-xs font-mono-tabular text-blue-700">
                          {r.overtimeMinutes && r.overtimeMinutes > 0
                            ? `Lembur ${formatMinutesToHoursText(r.overtimeMinutes)}`
                            : 'Tanpa lembur'}
                        </span>
                      </div>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-blue-700">
                        <Clock className="w-3.5 h-3.5" />
                        <span>Sedang Bekerja</span>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
