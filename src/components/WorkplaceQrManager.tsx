import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  Check,
  Copy,
  Database,
  Download,
  LocateFixed,
  MapPin,
  Plus,
  Printer,
  QrCode,
  Trash2,
  X,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import type { EmployeeProfile, OvertimeMode, Workplace } from '../types/attendance';
import { VALIDATION_LIMITS } from '../types/attendance';
import {
  calculateClockOutMetrics,
  formatRupiah,
  getIsoWeekKey,
  getLocalDateKey,
  getLocalMonthKey,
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
  return `LOK_${random}_${Date.now().toString().slice(-4)}`;
}

const DEFAULT_FORM: WorkplaceFormState = {
  name: '',
  address: '',
  latitude: '-6.208800',
  longitude: '106.845600',
  radiusMeters: '100',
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
  currentEmployee,
  onChanged,
}: WorkplaceQrManagerProps) {
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<WorkplaceFormState>(DEFAULT_FORM);
  const [saving, setSaving] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [gpsBusy, setGpsBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [qrImages, setQrImages] = useState<Record<string, string>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [printWorkplace, setPrintWorkplace] = useState<Workplace | null>(null);

  // Generate gambar QR untuk setiap lokasi kerja
  useEffect(() => {
    let cancelled = false;
    async function buildQrs() {
      const next: Record<string, string> = {};
      for (const wp of workplaces) {
        try {
          next[wp.id] = await QRCode.toDataURL(`HADIRQR:${wp.qrToken}`, {
            width: 360,
            margin: 2,
            color: { dark: '#0f172a', light: '#ffffff' },
          });
        } catch {
          // Abaikan kegagalan render QR satuan
        }
      }
      if (!cancelled) setQrImages(next);
    }
    buildQrs();
    return () => {
      cancelled = true;
    };
  }, [workplaces]);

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

    if (!name) return setFormError('Nama lokasi wajib diisi.');
    if (Number.isNaN(lat) || lat < -90 || lat > 90) return setFormError('Latitude tidak valid (-90 s.d. 90).');
    if (Number.isNaN(lng) || lng < -180 || lng > 180) return setFormError('Longitude tidak valid (-180 s.d. 180).');
    if (Number.isNaN(radius) || radius < 10 || radius > 10000) return setFormError('Radius harus antara 10 hingga 10.000 meter.');
    if (qrToken.length < 6) return setFormError('Kode QR minimal 6 karakter (huruf, angka, _ atau -).');
    if (!VALIDATION_LIMITS.TIME_REGEX.test(form.shiftStart) || !VALIDATION_LIMITS.TIME_REGEX.test(form.shiftEnd)) {
      return setFormError('Format jam shift harus HH:mm.');
    }

    setSaving(true);
    try {
      const targetId = form.id || doc(collection(db, 'workplaces')).id;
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
        onChanged(`Lokasi "${name}" diperbarui.`);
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
        onChanged(`Lokasi "${name}" dan QR Code berhasil dibuat.`);
      }
      setFormOpen(false);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (wp: Workplace) => {
    try {
      await deleteDoc(doc(db, 'workplaces', wp.id));
      onChanged(`Lokasi "${wp.name}" dihapus.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `workplaces/${wp.id}`);
    }
  };

  const handleDownloadQr = (wp: Workplace) => {
    const dataUrl = qrImages[wp.id];
    if (!dataUrl) return;
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `QR_Absen_${sanitizeIdSegment(wp.name)}.png`;
    a.click();
  };

  const handleCopyToken = async (wp: Workplace) => {
    await navigator.clipboard.writeText(`HADIRQR:${wp.qrToken}`);
    setCopiedId(wp.id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const handlePrintPoster = (wp: Workplace) => {
    setPrintWorkplace(wp);
    setTimeout(() => {
      window.print();
    }, 100);
  };

  /**
   * Membuat 1 lokasi kantor + 6 catatan absensi contoh (untuk minggu berjalan & minggu lalu)
   * hanya saat admin menekan tombol secara eksplisit.
   */
  const handleSeedDemoData = async () => {
    setSeeding(true);
    try {
      let baseLat = -6.2088;
      let baseLng = 106.8456;
      try {
        const pos = await requestAccuratePosition();
        baseLat = Number(pos.latitude.toFixed(6));
        baseLng = Number(pos.longitude.toFixed(6));
      } catch {
        // Gunakan koordinat fallback jika izin lokasi belum diberikan
      }

      const wpId = 'kantor_pusat_demo';
      const wpPayload = {
        name: 'Kantor Pusat',
        address: 'Area Operasional Utama (GPS Terkalibrasi)',
        latitude: baseLat,
        longitude: baseLng,
        radiusMeters: 200,
        qrToken: 'KANTOR_PUSAT_01',
        shiftStart: '08:00',
        shiftEnd: '17:00',
        lateGraceMinutes: 15,
        overtimeThresholdMinutes: 15,
        overtimeHourlyRate: 25000,
        overtimeMode: 'depnaker' as OvertimeMode,
        requireGpsRadius: false,
        isActive: true,
        createdBy: currentUserUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      await setDoc(doc(db, 'workplaces', wpId), wpPayload).catch((err) =>
        handleFirestoreError(err, OperationType.CREATE, `workplaces/${wpId}`)
      );

      // Buat 6 hari kerja terakhir (sebelum hari ini) agar rekap bulanan & mingguan langsung terisi
      const sampleDays = [
        { offsetDays: -8, inStr: '07:55', outStr: '18:30', late: 0 },
        { offsetDays: -7, inStr: '08:02', outStr: '19:15', late: 0 },
        { offsetDays: -6, inStr: '08:20', outStr: '17:05', late: 20 },
        { offsetDays: -3, inStr: '07:50', outStr: '18:45', late: 0 },
        { offsetDays: -2, inStr: '08:00', outStr: '19:30', late: 0 },
        { offsetDays: -1, inStr: '07:58', outStr: '17:45', late: 0 },
      ];

      const today = new Date();
      for (const s of sampleDays) {
        const dt = new Date(today);
        dt.setDate(today.getDate() + s.offsetDays);
        const dateKey = getLocalDateKey(dt);
        const monthKey = getLocalMonthKey(dt);
        const weekKey = getIsoWeekKey(dt);
        const recId = `${currentEmployee.uid}_${dateKey}`;

        const metrics = calculateClockOutMetrics({
          clockInTimeStr: s.inStr,
          clockOutTimeStr: s.outStr,
          workplace: wpPayload,
          employeeHourlyRate: currentEmployee.overtimeHourlyRate,
        });

        await setDoc(doc(db, 'attendanceRecords', recId), {
          userId: currentEmployee.uid,
          employeeName: currentEmployee.fullName,
          employeeCode: currentEmployee.employeeCode,
          department: currentEmployee.department,
          workplaceId: wpId,
          workplaceName: wpPayload.name,
          dateKey,
          monthKey,
          weekKey,
          status: 'completed',
          clockInAt: Timestamp.fromDate(dt),
          clockInTimeStr: s.inStr,
          clockInLat: baseLat,
          clockInLng: baseLng,
          clockInAccuracyMeters: 12,
          clockInDistanceMeters: 8,
          clockInGpsValid: true,
          clockInQrVerified: true,
          lateMinutes: s.late,
          clockOutAt: Timestamp.fromDate(dt),
          clockOutTimeStr: s.outStr,
          clockOutLat: baseLat,
          clockOutLng: baseLng,
          clockOutAccuracyMeters: 14,
          clockOutDistanceMeters: 11,
          clockOutGpsValid: true,
          clockOutQrVerified: true,
          workMinutes: metrics.workMinutes,
          regularMinutes: metrics.regularMinutes,
          overtimeMinutes: metrics.overtimeMinutes,
          overtimePay: metrics.overtimePay,
          notes: 'Data contoh simulasi 2 minggu',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }).catch((err) =>
          handleFirestoreError(err, OperationType.CREATE, `attendanceRecords/${recId}`)
        );
      }

      onChanged('Lokasi Kantor Pusat & 6 riwayat absen contoh berhasil dibuat.');
    } finally {
      setSeeding(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Aksi */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 no-print">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Lokasi Kantor, Geofence GPS & QR Checkpoint
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Atur titik koordinat GPS kantor, aturan jam lembur, dan cetak QR Code resmi untuk di-scan karyawan.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {workplaces.length === 0 && (
            <button
              type="button"
              disabled={seeding}
              onClick={handleSeedDemoData}
              className="min-h-[40px] inline-flex items-center gap-2 px-3.5 py-2 bg-slate-100 text-slate-800 text-xs font-medium rounded-xl hover:bg-slate-200 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Database className="w-4 h-4" />
              <span>{seeding ? 'Membuat Data...' : 'Buat Lokasi & Data Contoh'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={openCreate}
            className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 bg-blue-700 text-white text-xs font-semibold rounded-xl hover:bg-blue-800 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>Tambah Lokasi Kerja</span>
          </button>
        </div>
      </div>

      {/* Form Tambah / Edit Lokasi */}
      {formOpen && (
        <form
          onSubmit={handleSave}
          className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5 no-print"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h3 className="text-base font-semibold text-slate-900">
              {form.id ? 'Edit Lokasi Kerja & Aturan Lembur' : 'Tambah Lokasi Kerja Baru'}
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
                Nama Lokasi / Cabang
              </label>
              <input
                type="text"
                required
                maxLength={120}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Contoh: Kantor Pusat Jakarta"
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
                placeholder="Jl. Jend. Sudirman No. 10"
                className="w-full px-3.5 py-2 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
            </div>

            <div className="md:col-span-2 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Latitude GPS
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
                  Longitude GPS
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
                  Radius Geofence (meter)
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
                  Jam Masuk Standar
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

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Toleransi Terlambat (mnt)
                </label>
                <input
                  type="number"
                  min={0}
                  max={180}
                  value={form.lateGraceMinutes}
                  onChange={(e) => setForm({ ...form, lateGraceMinutes: e.target.value })}
                  className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-200 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Minimal Lembur (mnt)
                </label>
                <input
                  type="number"
                  min={0}
                  max={240}
                  value={form.overtimeThresholdMinutes}
                  onChange={(e) =>
                    setForm({ ...form, overtimeThresholdMinutes: e.target.value })
                  }
                  className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-200 rounded-xl"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Mode Hitung Lembur
                </label>
                <select
                  value={form.overtimeMode}
                  onChange={(e) =>
                    setForm({ ...form, overtimeMode: e.target.value as OvertimeMode })
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                >
                  <option value="depnaker">Depnaker (1.5x / 2x)</option>
                  <option value="flat">Tarif Flat per Jam</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Tarif Lembur Default (Rp/jam)
                </label>
                <input
                  type="number"
                  min={0}
                  step={1000}
                  value={form.overtimeHourlyRate}
                  onChange={(e) => setForm({ ...form, overtimeHourlyRate: e.target.value })}
                  className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-200 rounded-xl"
                />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-6 pt-2">
            <label className="inline-flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={form.requireGpsRadius}
                onChange={(e) => setForm({ ...form, requireGpsRadius: e.target.checked })}
                className="w-4 h-4 rounded border-slate-300 text-blue-700"
              />
              <span>Tandai catatan luar radius (scan tetap diizinkan)</span>
            </label>

            <label className="inline-flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={form.isActive}
                onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                className="w-4 h-4 rounded border-slate-300 text-blue-700"
              />
              <span>Lokasi aktif untuk absensi</span>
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
              {saving ? 'Menyimpan...' : 'Simpan Lokasi & QR'}
            </button>
          </div>
        </form>
      )}

      {/* Daftar Kartu Lokasi & QR Code */}
      {workplaces.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center space-y-3 no-print">
          <QrCode className="w-10 h-10 text-slate-300 mx-auto" />
          <h3 className="text-base font-semibold text-slate-900">
            Belum Ada Titik Lokasi & QR Code
          </h3>
          <p className="text-sm text-slate-500 max-w-md mx-auto">
            Tambahkan lokasi kantor Anda atau klik Buat Lokasi & Data Contoh untuk langsung mencoba scan QR dan melihat laporan bulanan serta lembur mingguan.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 no-print">
          {workplaces.map((wp) => (
            <div
              key={wp.id}
              className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col sm:flex-row gap-5"
            >
              {/* Gambar QR Code */}
              <div className="w-44 shrink-0 mx-auto sm:mx-0 flex flex-col items-center justify-center bg-slate-50 border border-slate-200 rounded-xl p-3">
                {qrImages[wp.id] ? (
                  <img
                    src={qrImages[wp.id]}
                    alt={`QR Code Absensi ${wp.name}`}
                    className="w-36 h-36 object-contain rounded-lg"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="w-36 h-36 bg-slate-100 rounded-lg animate-pulse" />
                )}
                <span className="mt-2 text-[11px] font-mono-tabular text-slate-600 truncate max-w-full">
                  {wp.qrToken}
                </span>
              </div>

              {/* Detail Lokasi */}
              <div className="flex-1 min-w-0 flex flex-col justify-between gap-4">
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-base font-semibold text-slate-900">
                        {wp.name}
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {wp.address || 'Alamat belum diisi'} · {wp.isActive ? 'Aktif' : 'Nonaktif'}
                      </p>
                    </div>
                  </div>

                  <div className="text-xs text-slate-600 space-y-1 font-mono-tabular pt-1">
                    <p className="flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span>
                        {wp.latitude.toFixed(6)}, {wp.longitude.toFixed(6)} (Radius {wp.radiusMeters} m)
                      </span>
                    </p>
                    <p>
                      Shift: {wp.shiftStart} – {wp.shiftEnd} · Toleransi {wp.lateGraceMinutes} mnt
                    </p>
                    <p>
                      Lembur: {wp.overtimeMode === 'depnaker' ? 'Depnaker 1.5x/2x' : 'Flat'} · {formatRupiah(wp.overtimeHourlyRate)}/jam
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => handleDownloadQr(wp)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-700 text-white text-xs font-medium rounded-lg hover:bg-blue-800 cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download QR</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handlePrintPoster(wp)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 text-slate-700 text-xs font-medium rounded-lg hover:bg-slate-200 cursor-pointer whitespace-nowrap"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Cetak</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCopyToken(wp)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 text-slate-700 text-xs font-medium rounded-lg hover:bg-slate-200 cursor-pointer whitespace-nowrap"
                  >
                    {copiedId === wp.id ? (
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
                    onClick={() => openEdit(wp)}
                    className="px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(wp)}
                    aria-label={`Hapus lokasi ${wp.name}`}
                    className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer ml-auto"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Poster Cetak QR Khusus Print */}
      {printWorkplace && qrImages[printWorkplace.id] && (
        <div className="hidden print-only p-10 text-center border-2 border-slate-900 rounded-3xl max-w-md mx-auto my-8">
          <p className="text-sm font-semibold text-blue-700">TITIK ABSENSI RESMI</p>
          <h1 className="text-2xl font-bold text-slate-900 mt-1">{printWorkplace.name}</h1>
          <p className="text-xs text-slate-600 mt-1">{printWorkplace.address}</p>
          <img
            src={qrImages[printWorkplace.id]}
            alt={`Poster QR ${printWorkplace.name}`}
            className="w-64 h-64 mx-auto my-6"
          />
          <p className="text-xs font-mono-tabular text-slate-700">
            Kode: HADIRQR:{printWorkplace.qrToken}
          </p>
          <p className="text-xs text-slate-500 mt-2">
            Scan QR ini menggunakan aplikasi Wigata Present untuk Jam Berangkat & Jam Pulang (Radius GPS {printWorkplace.radiusMeters} m).
          </p>
        </div>
      )}
    </div>
  );
}
