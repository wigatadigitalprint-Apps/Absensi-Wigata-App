import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  Check,
  Clock,
  Copy,
  Download,
  Edit3,
  LocateFixed,
  MapPin,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import {
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import type { EmployeeProfile, OvertimeMode, Workplace } from '../types/attendance';
import { VALIDATION_LIMITS } from '../types/attendance';
import {
  addMinutesToHHmm,
  calculateShiftDurationMinutes,
  formatMinutesToHoursText,
  formatRupiah,
  sanitizeIdSegment,
} from '../utils/attendanceMath';
import {
  detectDeviceKind,
  getDeviceLocationHelpText,
  isRunningInIframe,
  requestAccuratePosition,
} from '../hooks/useDeviceGeolocation';

interface WorkplaceQrManagerProps {
  workplaces: Workplace[];
  currentUserUid: string;
  currentEmployee: EmployeeProfile;
  onChanged: (msg: string) => void;
}

interface WorkplaceFormState {
  id?: string;
  name: string;
  address: string;
  latitude: string;
  longitude: string;
  radiusMeters: string;
  qrToken: string;
  shiftStart: string;
  shiftEnd: string;
  lateGraceMinutes: string;
  overtimeThresholdMinutes: string;
  overtimeHourlyRate: string;
  overtimeMode: OvertimeMode;
  requireGpsRadius: boolean;
  isActive: boolean;
}

function generateQrToken(): string {
  const random = Math.random().toString(36).substring(2, 8).toUpperCase();
  return `WIGATA_${random}`;
}

const DEFAULT_FORM: WorkplaceFormState = {
  name: 'Kantor Wigata Present',
  address: 'Lokasi Kerja Utama',
  latitude: '-6.208800',
  longitude: '106.845600',
  radiusMeters: '150',
  qrToken: generateQrToken(),
  shiftStart: '08:00',
  shiftEnd: '17:00',
  lateGraceMinutes: '15',
  overtimeThresholdMinutes: '15',
  overtimeHourlyRate: '25000',
  overtimeMode: 'depnaker',
  requireGpsRadius: false,
  isActive: true,
};

export function WorkplaceQrManager({
  workplaces,
  currentUserUid,
  onChanged,
}: WorkplaceQrManagerProps) {
  const primaryWorkplace =
    workplaces.find((w) => w.id === 'wigata_main_qr') ||
    workplaces.find((w) => w.isActive) ||
    workplaces[0] ||
    null;

  const extraWorkplaces = primaryWorkplace
    ? workplaces.filter((w) => w.id !== primaryWorkplace.id)
    : [];

  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<WorkplaceFormState>(DEFAULT_FORM);
  const [saving, setSaving] = useState(false);
  const [rotatingToken, setRotatingToken] = useState(false);
  const [gpsBusy, setGpsBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);

  // State khusus kartu Pengaturan Jam Berangkat, Jam Kerja & Lembur
  const [schedStart, setSchedStart] = useState('08:00');
  const [schedEnd, setSchedEnd] = useState('17:00');
  const [schedGrace, setSchedGrace] = useState('15');
  const [schedOtThreshold, setSchedOtThreshold] = useState('15');
  const [schedOtMode, setSchedOtMode] = useState<OvertimeMode>('depnaker');
  const [schedOtRate, setSchedOtRate] = useState('25000');
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [scheduleError, setScheduleError] = useState<string | null>(null);

  useEffect(() => {
    if (!primaryWorkplace) {
      setQrDataUrl('');
      return;
    }
    setSchedStart(primaryWorkplace.shiftStart);
    setSchedEnd(primaryWorkplace.shiftEnd);
    setSchedGrace(String(primaryWorkplace.lateGraceMinutes));
    setSchedOtThreshold(String(primaryWorkplace.overtimeThresholdMinutes));
    setSchedOtMode(primaryWorkplace.overtimeMode);
    setSchedOtRate(String(primaryWorkplace.overtimeHourlyRate));
  }, [primaryWorkplace]);

  useEffect(() => {
    if (!primaryWorkplace) {
      setQrDataUrl('');
      return;
    }
    let cancelled = false;
    QRCode.toDataURL(`HADIRQR:${primaryWorkplace.qrToken}`, {
      width: 420,
      margin: 2,
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [primaryWorkplace]);

  const fillWithCurrentGps = async () => {
    setGpsBusy(true);
    setFormError(null);
    try {
      const pos = await requestAccuratePosition();
      setForm((prev) => ({
        ...prev,
        latitude: pos.latitude.toFixed(6),
        longitude: pos.longitude.toFixed(6),
      }));
    } catch (err) {
      const geoErr = err as { code?: number; message?: string };
      if (geoErr?.code === 1) {
        setFormError(
          `Izin lokasi ditolak. ${getDeviceLocationHelpText(detectDeviceKind(), isRunningInIframe())}`
        );
      } else {
        setFormError(
          geoErr?.message ||
            'Gagal membaca koordinat GPS saat ini. Pastikan layanan lokasi pada perangkat aktif.'
        );
      }
    } finally {
      setGpsBusy(false);
    }
  };

  const openCreate = () => {
    setForm({ ...DEFAULT_FORM, qrToken: generateQrToken() });
    setFormError(null);
    setFormOpen(true);
  };

  const openEdit = (wp: Workplace) => {
    setForm({
      id: wp.id,
      name: wp.name,
      address: wp.address,
      latitude: String(wp.latitude),
      longitude: String(wp.longitude),
      radiusMeters: String(wp.radiusMeters),
      qrToken: wp.qrToken,
      shiftStart: wp.shiftStart,
      shiftEnd: wp.shiftEnd,
      lateGraceMinutes: String(wp.lateGraceMinutes),
      overtimeThresholdMinutes: String(wp.overtimeThresholdMinutes),
      overtimeHourlyRate: String(wp.overtimeHourlyRate),
      overtimeMode: wp.overtimeMode,
      requireGpsRadius: wp.requireGpsRadius,
      isActive: wp.isActive,
    });
    setFormError(null);
    setFormOpen(true);
  };

  const applySchedulePresetHours = (hours: number) => {
    const startVal = VALIDATION_LIMITS.TIME_REGEX.test(schedStart)
      ? schedStart
      : '08:00';
    setSchedEnd(addMinutesToHHmm(startVal, Math.round(hours * 60)));
  };

  const handleSaveScheduleDirect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!primaryWorkplace) return;
    setScheduleError(null);

    if (
      !VALIDATION_LIMITS.TIME_REGEX.test(schedStart) ||
      !VALIDATION_LIMITS.TIME_REGEX.test(schedEnd)
    ) {
      setScheduleError('Format jam berangkat dan jam pulang harus HH:mm.');
      return;
    }
    if (schedStart === schedEnd) {
      setScheduleError('Jam pulang tidak boleh sama persis dengan jam berangkat.');
      return;
    }

    const graceNum = Math.max(0, Math.min(180, Math.round(Number(schedGrace) || 0)));
    const otThresholdNum = Math.max(
      0,
      Math.min(240, Math.round(Number(schedOtThreshold) || 0))
    );
    const otRateNum = Math.max(
      0,
      Math.min(10000000, Math.round(Number(schedOtRate) || 0))
    );

    setSavingSchedule(true);
    try {
      await updateDoc(doc(db, 'workplaces', primaryWorkplace.id), {
        shiftStart: schedStart,
        shiftEnd: schedEnd,
        lateGraceMinutes: graceNum,
        overtimeThresholdMinutes: otThresholdNum,
        overtimeMode: schedOtMode,
        overtimeHourlyRate: otRateNum,
        updatedAt: serverTimestamp(),
      }).catch((err) =>
        handleFirestoreError(err, OperationType.UPDATE, `workplaces/${primaryWorkplace.id}`)
      );

      const durMin = calculateShiftDurationMinutes(schedStart, schedEnd);
      onChanged(
        `Jam berangkat (${schedStart}), jam pulang (${schedEnd} · ${formatMinutesToHoursText(durMin)}), dan aturan lembur disimpan.`
      );
    } finally {
      setSavingSchedule(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const name = form.name.trim().slice(0, VALIDATION_LIMITS.NAME_MAX);
    const address = form.address.trim().slice(0, VALIDATION_LIMITS.ADDRESS_MAX);
    const lat = Number(form.latitude);
    const lng = Number(form.longitude);
    const radius = Number(form.radiusMeters);
    const qrToken = sanitizeIdSegment(form.qrToken.trim());
    const lateGrace = Number(form.lateGraceMinutes);
    const otThreshold = Number(form.overtimeThresholdMinutes);
    const otRate = Number(form.overtimeHourlyRate);

    if (!name) return setFormError('Nama kantor wajib diisi.');
    if (Number.isNaN(lat) || lat < -90 || lat > 90)
      return setFormError('Latitude tidak valid (-90 s.d. 90).');
    if (Number.isNaN(lng) || lng < -180 || lng > 180)
      return setFormError('Longitude tidak valid (-180 s.d. 180).');
    if (Number.isNaN(radius) || radius < 10 || radius > 10000)
      return setFormError('Radius harus antara 10 hingga 10.000 meter.');
    if (qrToken.length < 6)
      return setFormError('Kode QR minimal 6 karakter (huruf, angka, _ atau -).');
    if (
      !VALIDATION_LIMITS.TIME_REGEX.test(form.shiftStart) ||
      !VALIDATION_LIMITS.TIME_REGEX.test(form.shiftEnd)
    ) {
      return setFormError('Format jam shift harus HH:mm.');
    }
    if (form.shiftStart === form.shiftEnd) {
      return setFormError('Jam pulang tidak boleh sama dengan jam berangkat.');
    }

    setSaving(true);
    try {
      const targetId = form.id || 'wigata_main_qr';
      const path = `workplaces/${targetId}`;

      if (form.id) {
        await updateDoc(doc(db, 'workplaces', targetId), {
          name,
          address,
          latitude: lat,
          longitude: lng,
          radiusMeters: Math.round(radius),
          qrToken,
          shiftStart: form.shiftStart,
          shiftEnd: form.shiftEnd,
          lateGraceMinutes: Math.max(0, Math.min(180, Math.round(lateGrace || 0))),
          overtimeThresholdMinutes: Math.max(0, Math.min(240, Math.round(otThreshold || 0))),
          overtimeHourlyRate: Math.max(0, Math.min(10000000, Math.round(otRate || 0))),
          overtimeMode: form.overtimeMode,
          requireGpsRadius: form.requireGpsRadius,
          isActive: form.isActive,
          updatedAt: serverTimestamp(),
        }).catch((err) => handleFirestoreError(err, OperationType.UPDATE, path));
        onChanged('Pengaturan QR utama & lokasi kantor diperbarui.');
      } else {
        await setDoc(doc(db, 'workplaces', targetId), {
          name,
          address,
          latitude: lat,
          longitude: lng,
          radiusMeters: Math.round(radius),
          qrToken,
          shiftStart: form.shiftStart,
          shiftEnd: form.shiftEnd,
          lateGraceMinutes: Math.max(0, Math.min(180, Math.round(lateGrace || 0))),
          overtimeThresholdMinutes: Math.max(0, Math.min(240, Math.round(otThreshold || 0))),
          overtimeHourlyRate: Math.max(0, Math.min(10000000, Math.round(otRate || 0))),
          overtimeMode: form.overtimeMode,
          requireGpsRadius: form.requireGpsRadius,
          isActive: form.isActive,
          createdBy: currentUserUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }).catch((err) => handleFirestoreError(err, OperationType.CREATE, path));
        onChanged('1 QR Absensi Utama berhasil dibuat.');
      }
      setFormOpen(false);
    } finally {
      setSaving(false);
    }
  };

  const handleRegenerateQr = async () => {
    if (!primaryWorkplace) return;
    setRotatingToken(true);
    try {
      const nextToken = generateQrToken();
      await updateDoc(doc(db, 'workplaces', primaryWorkplace.id), {
        qrToken: nextToken,
        isActive: true,
        updatedAt: serverTimestamp(),
      }).catch((err) =>
        handleFirestoreError(err, OperationType.UPDATE, `workplaces/${primaryWorkplace.id}`)
      );
      onChanged(`Kode QR diperbarui menjadi HADIRQR:${nextToken}.`);
    } finally {
      setRotatingToken(false);
    }
  };

  const handleDeleteExtra = async (wp: Workplace) => {
    try {
      await deleteDoc(doc(db, 'workplaces', wp.id));
      onChanged(`QR tambahan "${wp.name}" dihapus.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `workplaces/${wp.id}`);
    }
  };

  const handleDownloadQr = () => {
    if (!qrDataUrl || !primaryWorkplace) return;
    const a = document.createElement('a');
    a.href = qrDataUrl;
    a.download = `QR_Absen_${sanitizeIdSegment(primaryWorkplace.name)}.png`;
    a.click();
  };

  const handleCopyToken = async () => {
    if (!primaryWorkplace) return;
    await navigator.clipboard.writeText(`HADIRQR:${primaryWorkplace.qrToken}`);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const schedDurationMin = calculateShiftDurationMinutes(schedStart, schedEnd);
  const schedHoursDecimal = Number((schedDurationMin / 60).toFixed(2));
  const activeDurationMin = primaryWorkplace
    ? calculateShiftDurationMinutes(primaryWorkplace.shiftStart, primaryWorkplace.shiftEnd)
    : 540;

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 no-print">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Pengaturan 1 QR Code Admin, Jam Berangkat & Jam Kerja
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Atur 1 QR Code absen berangkat & pulang beserta jam berangkat standar, durasi jam kerja, dan perhitungan lembur.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {primaryWorkplace ? (
            <button
              type="button"
              onClick={() => openEdit(primaryWorkplace)}
              className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 bg-slate-900 text-white text-xs font-semibold rounded-xl hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Edit3 className="w-4 h-4" />
              <span>Edit Info Kantor & GPS</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={openCreate}
              className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 bg-blue-700 text-white text-xs font-semibold rounded-xl hover:bg-blue-800 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>Buat 1 QR Utama</span>
            </button>
          )}
        </div>
      </div>

      {/* Form Khusus Jadwal Jam Berangkat, Durasi Jam Kerja & Lembur (Langsung Tersedia untuk Admin) */}
      {primaryWorkplace && (
        <form
          onSubmit={handleSaveScheduleDirect}
          className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5 no-print"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
            <div className="flex items-start gap-2.5">
              <Clock className="w-5 h-5 text-blue-700 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Atur Jam Berangkat & Jam Kerja Karyawan
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Jadwal ini menjadi acuan otomatis untuk menghitung keterlambatan saat scan masuk dan lembur saat scan pulang.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {[7, 8, 9, 10].map((hrs) => (
                <button
                  key={hrs}
                  type="button"
                  onClick={() => applySchedulePresetHours(hrs)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                    Math.abs(schedHoursDecimal - hrs) < 0.05
                      ? 'bg-blue-700 text-white border-blue-700'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {hrs} Jam Kerja
                </button>
              ))}
            </div>
          </div>

          {scheduleError && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
              {scheduleError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Jam Berangkat Standar
              </label>
              <input
                type="time"
                required
                value={schedStart}
                onChange={(e) => setSchedStart(e.target.value)}
                className="w-full px-3.5 py-2 text-sm font-mono-tabular bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Jam Pulang Standar
              </label>
              <input
                type="time"
                required
                value={schedEnd}
                onChange={(e) => setSchedEnd(e.target.value)}
                className="w-full px-3.5 py-2 text-sm font-mono-tabular bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Total Jam Kerja (Jam) · {formatMinutesToHoursText(schedDurationMin)}
              </label>
              <input
                type="number"
                min={1}
                max={16}
                step={0.5}
                value={schedHoursDecimal}
                onChange={(e) => {
                  const hrs = Number(e.target.value);
                  if (!Number.isNaN(hrs) && hrs >= 1 && hrs <= 16) {
                    applySchedulePresetHours(hrs);
                  }
                }}
                className="w-full px-3.5 py-2 text-sm font-mono-tabular bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Toleransi Terlambat (Menit)
              </label>
              <input
                type="number"
                min={0}
                max={180}
                value={schedGrace}
                onChange={(e) => setSchedGrace(e.target.value)}
                className="w-full px-3.5 py-2 text-sm font-mono-tabular bg-slate-50 border border-slate-200 rounded-xl"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Minimal Lembur (Menit)
              </label>
              <input
                type="number"
                min={0}
                max={240}
                value={schedOtThreshold}
                onChange={(e) => setSchedOtThreshold(e.target.value)}
                className="w-full px-3.5 py-2 text-sm font-mono-tabular bg-slate-50 border border-slate-200 rounded-xl"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Mode Lembur
                </label>
                <select
                  value={schedOtMode}
                  onChange={(e) => setSchedOtMode(e.target.value as OvertimeMode)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-slate-50"
                >
                  <option value="depnaker">Depnaker (1.5x/2x)</option>
                  <option value="flat">Flat/Jam</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Tarif Lembur (Rp/jam)
                </label>
                <input
                  type="number"
                  min={0}
                  step={1000}
                  value={schedOtRate}
                  onChange={(e) => setSchedOtRate(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono-tabular bg-slate-50 border border-slate-200 rounded-xl"
                />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100">
            <p className="text-xs text-slate-500 font-mono-tabular">
              Jadwal aktif: Berangkat {schedStart} – Pulang {schedEnd} ({formatMinutesToHoursText(schedDurationMin)}) · Toleransi {schedGrace || 0} mnt
            </p>
            <button
              type="submit"
              disabled={savingSchedule}
              className="min-h-[40px] px-5 py-2 bg-blue-700 text-white text-xs font-semibold rounded-xl hover:bg-blue-800 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
            >
              {savingSchedule ? 'Menyimpan...' : 'Simpan Jam Berangkat & Kerja'}
            </button>
          </div>
        </form>
      )}

      {formOpen && (
        <form
          onSubmit={handleSave}
          className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5 no-print"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h3 className="text-base font-semibold text-slate-900">
              {form.id ? 'Edit Info Kantor, Token QR & GPS' : 'Buat 1 QR Absensi Utama'}
            </h3>
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {formError && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Nama Kantor / Usaha
              </label>
              <input
                type="text"
                required
                maxLength={120}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Contoh: Kantor Wigata Present"
                className="w-full px-3.5 py-2 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Alamat Ringkas
              </label>
              <input
                type="text"
                maxLength={240}
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
                placeholder="Lokasi Kerja Utama"
                className="w-full px-3.5 py-2 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
            </div>

            <div className="md:col-span-2 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Latitude GPS (Opsional)
                </label>
                <input
                  type="number"
                  step="any"
                  required
                  value={form.latitude}
                  onChange={(e) => setForm({ ...form, latitude: e.target.value })}
                  className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-200 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Longitude GPS (Opsional)
                </label>
                <input
                  type="number"
                  step="any"
                  required
                  value={form.longitude}
                  onChange={(e) => setForm({ ...form, longitude: e.target.value })}
                  className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-200 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Radius Info GPS (meter)
                </label>
                <input
                  type="number"
                  min={10}
                  max={10000}
                  required
                  value={form.radiusMeters}
                  onChange={(e) => setForm({ ...form, radiusMeters: e.target.value })}
                  className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-200 rounded-xl"
                />
              </div>
              <button
                type="button"
                onClick={fillWithCurrentGps}
                disabled={gpsBusy}
                className="min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-slate-900 text-white text-xs font-medium rounded-xl hover:bg-slate-800 cursor-pointer whitespace-nowrap"
              >
                <LocateFixed className="w-4 h-4" />
                <span>{gpsBusy ? 'Membaca...' : 'Ambil GPS Saat Ini'}</span>
              </button>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Token QR Unik (huruf/angka/_/-)
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  required
                  minLength={6}
                  maxLength={64}
                  value={form.qrToken}
                  onChange={(e) => setForm({ ...form, qrToken: e.target.value })}
                  className="flex-1 px-3 py-2 text-sm font-mono-tabular border border-slate-200 rounded-xl"
                />
                <button
                  type="button"
                  onClick={() => setForm({ ...form, qrToken: generateQrToken() })}
                  className="px-3 py-2 text-xs font-medium bg-slate-100 text-slate-700 rounded-xl hover:bg-slate-200 cursor-pointer whitespace-nowrap"
                >
                  Acak
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Jam Berangkat Standar
                </label>
                <input
                  type="time"
                  required
                  value={form.shiftStart}
                  onChange={(e) => setForm({ ...form, shiftStart: e.target.value })}
                  className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-200 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Jam Pulang Standar
                </label>
                <input
                  type="time"
                  required
                  value={form.shiftEnd}
                  onChange={(e) => setForm({ ...form, shiftEnd: e.target.value })}
                  className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-200 rounded-xl"
                />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-6 pt-2">
            <label className="inline-flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={form.isActive}
                onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                className="w-4 h-4 rounded border-slate-300 text-blue-700"
              />
              <span>QR aktif untuk scan absen berangkat & pulang</span>
            </label>
          </div>

          <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-xl hover:bg-slate-200 cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 text-xs font-semibold text-white bg-blue-700 rounded-xl hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
            >
              {saving ? 'Menyimpan...' : 'Simpan Pengaturan QR'}
            </button>
          </div>
        </form>
      )}

      {!primaryWorkplace ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center space-y-3 no-print">
          <QrCode className="w-10 h-10 text-slate-300 mx-auto" />
          <h3 className="text-base font-semibold text-slate-900">
            QR Absensi Belum Dibuat
          </h3>
          <p className="text-sm text-slate-500 max-w-md mx-auto">
            Klik tombol Buat 1 QR Utama di atas untuk menerbitkan satu QR Code yang dapat di-scan karyawan saat jam berangkat maupun jam pulang.
          </p>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 flex flex-col md:flex-row gap-6 no-print">
          <div className="w-52 shrink-0 mx-auto md:mx-0 flex flex-col items-center justify-center bg-slate-50 border border-slate-200 rounded-2xl p-4">
            {qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt={`QR Code Absensi ${primaryWorkplace.name}`}
                className="w-44 h-44 object-contain rounded-xl bg-white p-1"
                referrerPolicy="no-referrer"
              />
            ) : (
              <div className="w-44 h-44 bg-slate-100 rounded-xl animate-pulse" />
            )}
            <span className="mt-2.5 text-xs font-mono-tabular text-slate-700 truncate max-w-full">
              HADIRQR:{primaryWorkplace.qrToken}
            </span>
          </div>

          <div className="flex-1 min-w-0 flex flex-col justify-between gap-5">
            <div className="space-y-2.5">
              <div>
                <h3 className="text-lg font-semibold text-slate-900">
                  {primaryWorkplace.name}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {primaryWorkplace.address || 'Lokasi Kerja Utama'} ·{' '}
                  {primaryWorkplace.isActive ? 'Aktif untuk Berangkat & Pulang' : 'Nonaktif'}
                </p>
              </div>

              <div className="text-xs text-slate-600 space-y-1.5 font-mono-tabular pt-1">
                <p className="flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span>
                    Koordinat Referensi: {primaryWorkplace.latitude.toFixed(6)},{' '}
                    {primaryWorkplace.longitude.toFixed(6)} (Radius info {primaryWorkplace.radiusMeters} m)
                  </span>
                </p>
                <p>
                  Jam Kerja: Berangkat {primaryWorkplace.shiftStart} – Pulang {primaryWorkplace.shiftEnd} ({formatMinutesToHoursText(activeDurationMin)}) · Toleransi Telat{' '}
                  {primaryWorkplace.lateGraceMinutes} mnt
                </p>
                <p>
                  Aturan Lembur:{' '}
                  {primaryWorkplace.overtimeMode === 'depnaker'
                    ? 'Depnaker (1.5x / 2x)'
                    : 'Tarif Flat'}{' '}
                  · {formatRupiah(primaryWorkplace.overtimeHourlyRate)}/jam · Min.{' '}
                  {primaryWorkplace.overtimeThresholdMinutes} mnt
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={handleDownloadQr}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 bg-blue-700 text-white text-xs font-semibold rounded-xl hover:bg-blue-800 cursor-pointer whitespace-nowrap"
              >
                <Download className="w-4 h-4" />
                <span>Download QR</span>
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-100 text-slate-700 text-xs font-medium rounded-xl hover:bg-slate-200 cursor-pointer whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Cetak Poster</span>
              </button>
              <button
                type="button"
                onClick={handleCopyToken}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-100 text-slate-700 text-xs font-medium rounded-xl hover:bg-slate-200 cursor-pointer whitespace-nowrap"
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-700" />
                    <span>Tersalin</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Salin Kode</span>
                  </>
                )}
              </button>
              <button
                type="button"
                disabled={rotatingToken}
                onClick={handleRegenerateQr}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-100 text-slate-700 text-xs font-medium rounded-xl hover:bg-slate-200 disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${rotatingToken ? 'animate-spin' : ''}`} />
                <span>Ganti Kode QR</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {extraWorkplaces.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 space-y-2.5 no-print">
          <p className="text-xs font-semibold text-amber-900">
            Ditemukan {extraWorkplaces.length} QR lama tambahan — cukup gunakan 1 QR utama di atas
          </p>
          <div className="flex flex-wrap gap-2">
            {extraWorkplaces.map((wp) => (
              <button
                key={wp.id}
                type="button"
                onClick={() => handleDeleteExtra(wp)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-amber-300 text-xs text-amber-900 rounded-lg hover:bg-amber-100 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5 text-red-600" />
                <span>Hapus QR Lama: {wp.name}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {primaryWorkplace && qrDataUrl && (
        <div className="hidden print-only p-10 text-center border-2 border-slate-900 rounded-3xl max-w-md mx-auto my-8">
          <p className="text-sm font-semibold text-blue-700">QR ABSENSI RESMI</p>
          <h1 className="text-2xl font-bold text-slate-900 mt-1">{primaryWorkplace.name}</h1>
          <p className="text-xs text-slate-600 mt-1">{primaryWorkplace.address}</p>
          <img
            src={qrDataUrl}
            alt={`Poster QR ${primaryWorkplace.name}`}
            className="w-64 h-64 mx-auto my-6"
          />
          <p className="text-xs font-mono-tabular text-slate-700">
            Kode: HADIRQR:{primaryWorkplace.qrToken}
          </p>
          <p className="text-xs text-slate-500 mt-2">
            Scan 1 QR ini lewat aplikasi Wigata Present untuk Absen Berangkat dan Absen Pulang.
          </p>
        </div>
      )}
    </div>
  );
}
