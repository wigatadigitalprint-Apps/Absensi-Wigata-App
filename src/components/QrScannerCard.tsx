import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  Html5Qrcode,
  Html5QrcodeSupportedFormats,
  type CameraDevice,
} from 'html5-qrcode';
import {
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  AlertCircle,
  Camera,
  CameraOff,
  CheckCircle2,
  Clock,
  Keyboard,
  MapPin,
  QrCode,
  RefreshCw,
  SwitchCamera,
  Upload,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import type {
  AttendanceRecord,
  EmployeeProfile,
  Workplace,
} from '../types/attendance';
import {
  getDeviceLocationHelpText,
  useDeviceGeolocation,
} from '../hooks/useDeviceGeolocation';
import {
  calculateClockOutMetrics,
  calculateDistanceMeters,
  calculateLateMinutes,
  calculateShiftDurationMinutes,
  formatMinutesToHoursText,
  formatRupiah,
  formatTimeHHmm,
  getIsoWeekKey,
  getLocalDateKey,
  getLocalMonthKey,
  pad2,
} from '../utils/attendanceMath';

interface QrScannerCardProps {
  employee: EmployeeProfile;
  workplaces: Workplace[];
  todayRecord: AttendanceRecord | null;
  onScanCompleted: (message: string) => void;
  onOpenWorkplaceSetup?: () => void;
  isAdmin: boolean;
}

export function QrScannerCard({
  employee,
  workplaces,
  todayRecord,
  onScanCompleted,
  onOpenWorkplaceSetup,
  isAdmin,
}: QrScannerCardProps) {
  const activeWorkplaces = workplaces.filter((w) => w.isActive);

  const [now, setNow] = useState<Date>(() => new Date());
  const {
    gps,
    loading: gpsLoading,
    error: gpsError,
    permissionState,
    deviceKind,
    inIframe,
    requestGps,
  } = useDeviceGeolocation();

  const [isScanning, setIsScanning] = useState<boolean>(false);
  const [cameraStarting, setCameraStarting] = useState<boolean>(false);
  const [availableCameras, setAvailableCameras] = useState<CameraDevice[]>([]);
  const [activeCameraId, setActiveCameraId] = useState<string | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [manualOpen, setManualOpen] = useState<boolean>(false);
  const [manualToken, setManualToken] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [successReceipt, setSuccessReceipt] = useState<string | null>(null);

  const scannerRef = useRef<Html5Qrcode | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraCaptureInputRef = useRef<HTMLInputElement | null>(null);
  const processingRef = useRef<boolean>(false);

  // Jam digital real-time
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Bersihkan kamera saat komponen unmount
  useEffect(() => {
    return () => {
      if (scannerRef.current) {
        scannerRef.current.stop().catch(() => {});
      }
    };
  }, []);

  // Cari lokasi terdekat untuk info shift & lembur
  const nearestWorkplace = (() => {
    if (todayRecord) {
      const matched = activeWorkplaces.find((w) => w.id === todayRecord.workplaceId);
      if (matched) return matched;
    }
    if (activeWorkplaces.length === 0) return null;
    if (!gps) return activeWorkplaces[0];
    return [...activeWorkplaces].sort(
      (a, b) =>
        calculateDistanceMeters(gps.latitude, gps.longitude, a.latitude, a.longitude) -
        calculateDistanceMeters(gps.latitude, gps.longitude, b.latitude, b.longitude)
    )[0];
  })();

  const mode: 'clock_in' | 'clock_out' | 'done' = !todayRecord
    ? 'clock_in'
    : todayRecord.status === 'clocked_in'
      ? 'clock_out'
      : 'done';

  const stopCamera = async () => {
    if (scannerRef.current) {
      try {
        await scannerRef.current.stop();
        scannerRef.current.clear();
      } catch {
        // Abaikan jika sudah berhenti
      }
      scannerRef.current = null;
    }
    setIsScanning(false);
  };

  const extractToken = (rawText: string): string => {
    const trimmed = rawText.trim();
    if (trimmed.startsWith('HADIRQR:')) {
      return trimmed.slice('HADIRQR:'.length).trim();
    }
    return trimmed;
  };

  const handleVerifiedQrScan = async (rawQrText: string) => {
    if (processingRef.current || submitting) return;
    processingRef.current = true;
    setScanError(null);
    setSuccessReceipt(null);

    try {
      const token = extractToken(rawQrText);
      const matchedWorkplace = activeWorkplaces.find(
        (w) => w.qrToken.toLowerCase() === token.toLowerCase()
      );

      if (!matchedWorkplace) {
        setScanError(
          `QR Code "${token.slice(0, 28)}" tidak terdaftar pada lokasi kantor aktif mana pun.`
        );
        processingRef.current = false;
        return;
      }

      const hasGps = !!gps;
      const distanceMeters = hasGps
        ? calculateDistanceMeters(
            gps.latitude,
            gps.longitude,
            matchedWorkplace.latitude,
            matchedWorkplace.longitude
          )
        : 0;
      const isGpsValid = hasGps
        ? distanceMeters <= matchedWorkplace.radiusMeters
        : false;
      const latToSave = hasGps ? gps.latitude : 0;
      const lngToSave = hasGps ? gps.longitude : 0;
      const accToSave = hasGps ? Math.round(gps.accuracy) : 0;

      setSubmitting(true);
      await stopCamera();

      const scanTime = new Date();
      const dateKey = getLocalDateKey(scanTime);
      const monthKey = getLocalMonthKey(scanTime);
      const weekKey = getIsoWeekKey(scanTime);
      const timeStr = formatTimeHHmm(scanTime);
      const docId = `${employee.uid}_${dateKey}`;
      const recordPath = 'attendanceRecords';

      const gpsLabel = hasGps
        ? `jarak GPS ${distanceMeters} m${isGpsValid ? '' : ' (di luar radius)'}`
        : 'tanpa koordinat GPS';

      if (mode === 'clock_in') {
        const lateMinutes = calculateLateMinutes(
          timeStr,
          matchedWorkplace.shiftStart,
          matchedWorkplace.lateGraceMinutes
        );

        const payload = {
          userId: employee.uid,
          employeeName: employee.fullName.slice(0, 120),
          employeeCode: employee.employeeCode.slice(0, 40),
          department: employee.department.slice(0, 80),
          workplaceId: matchedWorkplace.id,
          workplaceName: matchedWorkplace.name.slice(0, 120),
          dateKey,
          monthKey,
          weekKey,
          status: 'clocked_in' as const,
          clockInAt: serverTimestamp(),
          clockInTimeStr: timeStr,
          clockInLat: latToSave,
          clockInLng: lngToSave,
          clockInAccuracyMeters: accToSave,
          clockInDistanceMeters: distanceMeters,
          clockInGpsValid: isGpsValid,
          clockInQrVerified: true,
          lateMinutes,
          notes: notes.trim().slice(0, 300),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };

        try {
          await setDoc(doc(db, recordPath, docId), payload);
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `${recordPath}/${docId}`);
        }

        const msg = `Absen Masuk tercatat pukul ${timeStr} di ${matchedWorkplace.name} (${gpsLabel}${lateMinutes > 0 ? `, terlambat ${lateMinutes} mnt` : ', tepat waktu'}).`;
        setSuccessReceipt(msg);
        onScanCompleted(msg);
      } else if (mode === 'clock_out' && todayRecord) {
        if (activeWorkplaces.length > 1 && todayRecord.workplaceId !== matchedWorkplace.id) {
          setScanError(
            `Anda absen masuk di ${todayRecord.workplaceName}. Scan pulang harus menggunakan QR lokasi yang sama.`
          );
          setSubmitting(false);
          processingRef.current = false;
          return;
        }

        const metrics = calculateClockOutMetrics({
          clockInTimeStr: todayRecord.clockInTimeStr,
          clockOutTimeStr: timeStr,
          workplace: matchedWorkplace,
          employeeHourlyRate: employee.overtimeHourlyRate,
        });

        const updatePayload = {
          status: 'completed' as const,
          clockOutAt: serverTimestamp(),
          clockOutTimeStr: timeStr,
          clockOutLat: latToSave,
          clockOutLng: lngToSave,
          clockOutAccuracyMeters: accToSave,
          clockOutDistanceMeters: distanceMeters,
          clockOutGpsValid: isGpsValid,
          clockOutQrVerified: true,
          workMinutes: metrics.workMinutes,
          regularMinutes: metrics.regularMinutes,
          overtimeMinutes: metrics.overtimeMinutes,
          overtimePay: metrics.overtimePay,
          notes: (notes.trim() || todayRecord.notes || '').slice(0, 300),
          updatedAt: serverTimestamp(),
        };

        try {
          await updateDoc(doc(db, recordPath, todayRecord.id), updatePayload);
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `${recordPath}/${todayRecord.id}`);
        }

        const otInfo =
          metrics.overtimeMinutes > 0
            ? ` · Lembur ${formatMinutesToHoursText(metrics.overtimeMinutes)} (${formatRupiah(metrics.overtimePay)})`
            : ' · Tanpa lembur';
        const msg = `Absen Pulang tercatat pukul ${timeStr} (${gpsLabel}) · Total kerja ${formatMinutesToHoursText(metrics.workMinutes)}${otInfo}.`;
        setSuccessReceipt(msg);
        onScanCompleted(msg);
      }
      setManualToken('');
      setNotes('');
    } finally {
      setSubmitting(false);
      processingRef.current = false;
    }
  };

  const pickPreferredRearCamera = (cameras: CameraDevice[]): CameraDevice | null => {
    if (cameras.length === 0) return null;
    const primaryRear = cameras.find(
      (c) =>
        /back|rear|belakang|environment|cam\s*0/i.test(c.label) &&
        !/wide|ultra|macro|depth|tele/i.test(c.label)
    );
    if (primaryRear) return primaryRear;
    const anyRear = cameras.find((c) =>
      /back|rear|belakang|environment/i.test(c.label)
    );
    return anyRear || cameras[cameras.length - 1];
  };

  const applyMobileVideoAttributes = () => {
    const video = document.querySelector('#qr-reader video') as HTMLVideoElement | null;
    if (video) {
      video.setAttribute('playsinline', 'true');
      video.setAttribute('muted', 'true');
      video.muted = true;
      video.playsInline = true;
    }
  };

  const formatCameraError = (err: unknown): string => {
    const rawMsg =
      err instanceof Error
        ? err.message
        : typeof err === 'string'
          ? err
          : '';
    const name =
      err && typeof err === 'object' && 'name' in err
        ? String((err as { name?: unknown }).name || '')
        : '';
    const combined = `${name} ${rawMsg}`.toLowerCase();

    if (
      combined.includes('notallowed') ||
      combined.includes('permission') ||
      combined.includes('denied')
    ) {
      return 'Izin kamera diblokir di browser/perangkat. Di Chrome Android ketuk ikon setelan/gembok di sebelah alamat web > Izin > Kamera > Izinkan, atau pakai tombol "Foto QR (Kamera HP)" di bawah.';
    }
    if (combined.includes('notreadable') || combined.includes('trackstart')) {
      return 'Kamera sedang dipakai aplikasi lain atau butuh dibuka ulang. Tutup aplikasi kamera lain lalu coba lagi, atau pakai tombol "Foto QR (Kamera HP)".';
    }
    if (combined.includes('notfound') || combined.includes('overconstrained')) {
      return 'Kamera belakang tidak terdeteksi langsung. Gunakan tombol "Foto QR (Kamera HP)" atau "Upload Gambar QR".';
    }
    if (typeof window !== 'undefined' && !window.isSecureContext) {
      return 'Kamera memerlukan alamat HTTPS yang aman.';
    }
    return 'Kamera live tidak dapat dibuka di browser ini (sering terjadi jika dibuka lewat preview/in-app browser). Gunakan "Foto QR (Kamera HP)" atau buka langsung di Chrome Android.';
  };

  const startCamera = async (preferredCameraId?: string) => {
    if (activeWorkplaces.length === 0) {
      setScanError(
        'Belum ada QR absensi aktif. Admin perlu mengaktifkan 1 QR utama terlebih dahulu.'
      );
      return;
    }
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia
    ) {
      setScanError(
        'Browser ini tidak mendukung kamera live. Gunakan tombol "Foto QR (Kamera HP)" untuk memotret QR langsung lewat kamera Android.'
      );
      return;
    }

    setScanError(null);
    setSuccessReceipt(null);
    setCameraStarting(true);

    // Hentikan sesi scanner sebelumnya jika masih aktif
    if (scannerRef.current) {
      try {
        await scannerRef.current.stop();
        scannerRef.current.clear();
      } catch {
        // Abaikan jika belum berjalan
      }
      scannerRef.current = null;
    }

    // Render #qr-reader secara sinkron di tick klik agar user-gesture Android tidak hilang
    flushSync(() => {
      setIsScanning(true);
    });

    try {
      const html5QrCode = new Html5Qrcode('qr-reader', {
        formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE],
        useBarCodeDetectorIfSupported: true,
        verbose: false,
      });
      scannerRef.current = html5QrCode;

      const scanConfig = {
        fps: 12,
        qrbox: (viewfinderWidth: number, viewfinderHeight: number) => {
          const minEdge = Math.min(viewfinderWidth, viewfinderHeight);
          const size = Math.max(150, Math.min(260, Math.floor(minEdge * 0.72)));
          return { width: size, height: size };
        },
      };

      const onDecoded = (decodedText: string) => {
        handleVerifiedQrScan(decodedText);
      };
      const onIgnoreFrame = () => {};

      if (preferredCameraId) {
        await html5QrCode.start(
          preferredCameraId,
          scanConfig,
          onDecoded,
          onIgnoreFrame
        );
        setActiveCameraId(preferredCameraId);
        applyMobileVideoAttributes();
      } else {
        try {
          await html5QrCode.start(
            { facingMode: 'environment' },
            scanConfig,
            onDecoded,
            onIgnoreFrame
          );
          applyMobileVideoAttributes();
        } catch (primaryErr) {
          // Fallback: beberapa perangkat Android menolak constraint facingMode dan butuh cameraId eksplisit
          const cameras = await Html5Qrcode.getCameras().catch(() => []);
          if (cameras.length === 0) {
            throw primaryErr;
          }
          setAvailableCameras(cameras);
          const bestCam = pickPreferredRearCamera(cameras) || cameras[0];
          await html5QrCode.start(bestCam.id, scanConfig, onDecoded, onIgnoreFrame);
          setActiveCameraId(bestCam.id);
          applyMobileVideoAttributes();
        }
      }

      // Ambil daftar kamera setelah izin diberikan agar user Android bisa ganti lensa jika perlu
      let runningDeviceId: string | undefined = preferredCameraId;
      try {
        const settings = html5QrCode.getRunningTrackSettings();
        if (settings?.deviceId) runningDeviceId = settings.deviceId;
      } catch {
        // Abaikan jika browser tidak mengekspos deviceId
      }

      Html5Qrcode.getCameras()
        .then((cams) => {
          if (cams.length > 0) {
            setAvailableCameras(cams);
            if (runningDeviceId) {
              setActiveCameraId(runningDeviceId);
            } else {
              const rear = pickPreferredRearCamera(cams);
              if (rear) setActiveCameraId(rear.id);
            }
          }
        })
        .catch(() => {});
    } catch (err) {
      setIsScanning(false);
      scannerRef.current = null;
      setScanError(formatCameraError(err));
    } finally {
      setCameraStarting(false);
    }
  };

  const handleSwitchCamera = () => {
    if (availableCameras.length < 2 || cameraStarting) return;
    const currentIdx = availableCameras.findIndex((c) => c.id === activeCameraId);
    const nextIdx = currentIdx >= 0 ? (currentIdx + 1) % availableCameras.length : 0;
    startCamera(availableCameras[nextIdx].id);
  };

  const handleFileQrUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setScanError(null);
    setSuccessReceipt(null);
    try {
      const tempScanner = new Html5Qrcode('qr-file-temp', {
        formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE],
        useBarCodeDetectorIfSupported: true,
        verbose: false,
      });
      const decoded = await tempScanner.scanFile(file, false);
      tempScanner.clear();
      await handleVerifiedQrScan(decoded);
    } catch {
      setScanError(
        'QR Code tidak terbaca dari foto/gambar tersebut. Pastikan QR terlihat fokus, terang, dan tidak terpotong.'
      );
    } finally {
      e.target.value = '';
    }
  };

  const clockDisplay = `${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`;
  const dateDisplay = new Intl.DateTimeFormat('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(now);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Kolom Kiri: Panel Jam, Status Hari Ini & Scanner QR */}
      <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-6 space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-slate-100">
          <div>
            <p className="text-xs font-medium text-slate-500">
              {dateDisplay}
            </p>
            <div className="text-4xl sm:text-5xl font-bold font-mono-tabular tracking-tight text-slate-900 mt-1">
              {clockDisplay}
            </div>
          </div>

          <div className="text-left sm:text-right">
            <p className="text-xs text-slate-500">Status Kehadiran Hari Ini</p>
            {mode === 'clock_in' && (
              <p className="text-sm font-semibold text-blue-700 mt-1">
                Siap Absen Masuk (Jam Berangkat)
              </p>
            )}
            {mode === 'clock_out' && todayRecord && (
              <p className="text-sm font-semibold text-amber-700 mt-1">
                Masuk {todayRecord.clockInTimeStr} · Menunggu Scan Pulang
              </p>
            )}
            {mode === 'done' && todayRecord && (
              <p className="text-sm font-semibold text-emerald-700 mt-1">
                Selesai · {todayRecord.clockInTimeStr} – {todayRecord.clockOutTimeStr}
              </p>
            )}
            <p className="text-xs text-slate-500 mt-1 font-mono-tabular">
              {employee.fullName} · {employee.employeeCode}
            </p>
          </div>
        </div>

        {/* Ringkasan Shift Saat Ini jika sudah clock in */}
        {todayRecord && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 py-3 border-b border-slate-100 text-sm">
            <div>
              <span className="block text-xs text-slate-500">Jam Berangkat</span>
              <span className="font-mono-tabular font-semibold text-slate-900">
                {todayRecord.clockInTimeStr}
              </span>
            </div>
            <div>
              <span className="block text-xs text-slate-500">Jam Pulang</span>
              <span className="font-mono-tabular font-semibold text-slate-900">
                {todayRecord.clockOutTimeStr || '--:--'}
              </span>
            </div>
            <div>
              <span className="block text-xs text-slate-500">Durasi Kerja</span>
              <span className="font-mono-tabular font-semibold text-slate-900">
                {todayRecord.workMinutes !== undefined
                  ? formatMinutesToHoursText(todayRecord.workMinutes)
                  : 'Berjalan'}
              </span>
            </div>
            <div>
              <span className="block text-xs text-slate-500">Lembur</span>
              <span className="font-mono-tabular font-semibold text-blue-700">
                {todayRecord.overtimeMinutes && todayRecord.overtimeMinutes > 0
                  ? `${formatMinutesToHoursText(todayRecord.overtimeMinutes)}`
                  : '0 mnt'}
              </span>
            </div>
          </div>
        )}

        {/* Alert jika belum ada lokasi */}
        {activeWorkplaces.length === 0 && (
          <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-sm text-amber-900 space-y-2">
            <p className="font-semibold">Belum Ada Lokasi Kerja & QR Code Aktif</p>
            <p className="text-amber-800">
              {isAdmin
                ? 'Tambahkan lokasi kantor pertama Anda agar QR Code lokasi dapat dibuat dan di-scan.'
                : 'Hubungi Admin/HR untuk menambahkan titik lokasi kantor dan QR Code absensi.'}
            </p>
            {isAdmin && onOpenWorkplaceSetup && (
              <button
                type="button"
                onClick={onOpenWorkplaceSetup}
                className="px-3.5 py-2 bg-amber-700 text-white text-xs font-medium rounded-lg hover:bg-amber-800 transition-colors cursor-pointer whitespace-nowrap"
              >
                Atur Lokasi & QR Kantor
              </button>
            )}
          </div>
        )}

        {/* Area Kamera QR Scanner */}
        {mode !== 'done' ? (
          <div className="space-y-4">
            {isScanning ? (
              <div className="space-y-3">
                <div className="relative rounded-2xl overflow-hidden bg-slate-950 border border-slate-800">
                  <div id="qr-reader" className="w-full min-h-[260px]" />
                  {cameraStarting && (
                    <div className="absolute inset-0 flex items-center justify-center bg-slate-950/70 text-xs text-white">
                      Membuka kamera perangkat...
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap gap-2.5">
                  {availableCameras.length > 1 && (
                    <button
                      type="button"
                      disabled={cameraStarting}
                      onClick={handleSwitchCamera}
                      className="flex-1 min-h-[44px] flex items-center justify-center gap-2 px-4 py-2.5 bg-blue-50 text-blue-700 text-sm font-medium rounded-xl hover:bg-blue-100 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <SwitchCamera className="w-4 h-4" />
                      <span>Ganti Lensa/Kamera</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={stopCamera}
                    className="flex-1 min-h-[44px] flex items-center justify-center gap-2 px-4 py-2.5 bg-slate-100 text-slate-800 text-sm font-medium rounded-xl hover:bg-slate-200 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <CameraOff className="w-4 h-4" />
                    <span>Tutup Kamera</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 p-6 text-center space-y-4">
                <div className="w-14 h-14 mx-auto rounded-2xl bg-blue-50 text-blue-700 flex items-center justify-center">
                  <QrCode className="w-7 h-7" />
                </div>
                <div className="max-w-sm mx-auto space-y-1">
                  <h3 className="text-base font-semibold text-slate-900">
                    {mode === 'clock_in'
                      ? 'Scan QR Lokasi untuk Jam Berangkat'
                      : 'Scan QR Lokasi untuk Jam Pulang'}
                  </h3>
                  <p className="text-xs text-slate-500">
                    Scan 1 QR Code yang dibuat Admin saat jam berangkat dan jam pulang. Tanpa foto selfie.
                  </p>
                </div>

                <div>
                  <label className="sr-only" htmlFor="attendance-notes">
                    Catatan opsional
                  </label>
                  <input
                    id="attendance-notes"
                    type="text"
                    maxLength={300}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Catatan shift/lembur (opsional)"
                    className="w-full max-w-md mx-auto block px-3.5 py-2 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>

                <div className="flex flex-col sm:flex-row flex-wrap items-center justify-center gap-2.5 pt-1">
                  <button
                    type="button"
                    disabled={submitting || activeWorkplaces.length === 0}
                    onClick={() => startCamera()}
                    className="w-full sm:w-auto min-h-[48px] inline-flex items-center justify-center gap-2 px-6 py-3 bg-blue-700 text-white text-sm font-semibold rounded-xl hover:bg-blue-800 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Camera className="w-4 h-4" />
                    <span>
                      {mode === 'clock_in'
                        ? 'Scan QR Masuk Sekarang'
                        : 'Scan QR Pulang Sekarang'}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={submitting || activeWorkplaces.length === 0}
                    onClick={() => cameraCaptureInputRef.current?.click()}
                    className="w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-slate-900 text-white text-sm font-medium rounded-xl hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Camera className="w-4 h-4" />
                    <span>Foto QR (Kamera HP)</span>
                  </button>

                  <button
                    type="button"
                    disabled={submitting || activeWorkplaces.length === 0}
                    onClick={() => fileInputRef.current?.click()}
                    className="w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-white border border-slate-200 text-slate-700 text-sm font-medium rounded-xl hover:bg-slate-50 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Upload className="w-4 h-4" />
                    <span>Upload Gambar QR</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setManualOpen((v) => !v)}
                    className="w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-white border border-slate-200 text-slate-700 text-sm font-medium rounded-xl hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Keyboard className="w-4 h-4" />
                    <span>Input Kode QR</span>
                  </button>
                </div>

                <input
                  ref={cameraCaptureInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={handleFileQrUpload}
                />
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={handleFileQrUpload}
                />
                <div id="qr-file-temp" className="hidden" />
              </div>
            )}

            {manualOpen && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (manualToken.trim()) {
                    handleVerifiedQrScan(manualToken);
                  }
                }}
                className="flex flex-col sm:flex-row gap-2 pt-2"
              >
                <input
                  type="text"
                  value={manualToken}
                  onChange={(e) => setManualToken(e.target.value)}
                  placeholder="Masukkan kode token QR lokasi (contoh: HADIRQR:KANTOR_PUSAT)"
                  className="flex-1 px-3.5 py-2.5 text-sm font-mono-tabular bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
                <button
                  type="submit"
                  disabled={submitting || !manualToken.trim()}
                  className="min-h-[44px] px-5 py-2.5 bg-slate-900 text-white text-sm font-medium rounded-xl hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  {submitting ? 'Memproses...' : 'Verifikasi Kode'}
                </button>
              </form>
            )}
          </div>
        ) : (
          <div className="p-5 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-emerald-950">
                Absensi Hari Ini Lengkap
              </h3>
              <p className="text-sm text-emerald-800">
                Anda sudah melakukan scan Jam Berangkat ({todayRecord?.clockInTimeStr}) dan Jam Pulang ({todayRecord?.clockOutTimeStr}) di {todayRecord?.workplaceName}.
              </p>
            </div>
          </div>
        )}

        {scanError && (
          <div className="p-4 rounded-xl bg-red-50 border border-red-200 flex items-start gap-2.5 text-sm text-red-800">
            <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
            <span>{scanError}</span>
          </div>
        )}

        {successReceipt && (
          <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 flex items-start gap-2.5 text-sm text-emerald-900">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
            <span>{successReceipt}</span>
          </div>
        )}
      </div>

      {/* Kolom Kanan: Status GPS & Jadwal Lokasi Aktif */}
      <div className="lg:col-span-5 space-y-5">
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <MapPin className="w-4 h-4 text-blue-700" />
              <h3 className="text-sm font-semibold text-slate-900">
                Status GPS & Lokasi Kerja
              </h3>
            </div>
            <button
              type="button"
              onClick={requestGps}
              disabled={gpsLoading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 transition-colors cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${gpsLoading ? 'animate-spin' : ''}`} />
              <span>{gps ? 'Muat Ulang GPS' : 'Izinkan GPS'}</span>
            </button>
          </div>

          {gps && (
            <div className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-between gap-2 text-xs font-mono-tabular text-slate-600">
              <span className="truncate">
                {gps.latitude.toFixed(6)}, {gps.longitude.toFixed(6)}
              </span>
              <span className="text-slate-400 whitespace-nowrap shrink-0">
                ±{Math.round(gps.accuracy)} m
              </span>
            </div>
          )}

          {!gps && !gpsLoading && permissionState !== 'denied' && (
            <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200 text-xs text-blue-900 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <span>
                Ketuk tombol di samping untuk memunculkan permintaan izin lokasi di perangkat ini.
              </span>
              <button
                type="button"
                onClick={requestGps}
                className="min-h-[36px] px-3.5 py-1.5 bg-blue-700 text-white font-semibold rounded-lg hover:bg-blue-800 cursor-pointer whitespace-nowrap shrink-0"
              >
                Aktifkan Lokasi
              </button>
            </div>
          )}

          {(gpsError || permissionState === 'denied') && (
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-2">
              <p className="font-semibold">
                Lokasi GPS belum aktif — scan QR tetap diizinkan tanpa blokir.
              </p>
              <p className="text-amber-800 leading-relaxed">
                {getDeviceLocationHelpText(deviceKind, inIframe)}
              </p>
              <button
                type="button"
                onClick={requestGps}
                className="min-h-[36px] px-3 py-1.5 bg-amber-700 text-white font-medium rounded-lg hover:bg-amber-800 cursor-pointer whitespace-nowrap"
              >
                Aktifkan GPS (Opsional)
              </button>
            </div>
          )}

          {activeWorkplaces.length > 0 ? (
            <div className="divide-y divide-slate-100">
              {activeWorkplaces.map((wp) => {
                const dist = gps
                  ? calculateDistanceMeters(
                      gps.latitude,
                      gps.longitude,
                      wp.latitude,
                      wp.longitude
                    )
                  : null;
                const inside = dist !== null && dist <= wp.radiusMeters;
                return (
                  <div key={wp.id} className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 truncate">
                        {wp.name}
                      </p>
                      <p className="text-xs text-slate-500 font-mono-tabular mt-0.5">
                        Berangkat {wp.shiftStart} – Pulang {wp.shiftEnd} ({formatMinutesToHoursText(calculateShiftDurationMinutes(wp.shiftStart, wp.shiftEnd))}) · Toleransi {wp.lateGraceMinutes} mnt
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      {dist !== null ? (
                        <>
                          <p
                            className={`text-xs font-mono-tabular font-semibold ${
                              inside ? 'text-emerald-700' : 'text-amber-700'
                            }`}
                          >
                            {dist} m
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {inside ? 'Dalam area' : 'Luar radius (tetap bisa scan)'}
                          </p>
                        </>
                      ) : (
                        <span className="text-xs text-slate-400">Menunggu GPS</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-xs text-slate-500">
              Belum ada titik lokasi kantor yang terdaftar.
            </p>
          )}

          {nearestWorkplace && (
            <div className="pt-3 border-t border-slate-100 flex items-center gap-2 text-xs text-slate-500">
              <Clock className="w-3.5 h-3.5 shrink-0" />
              <span>
                Lembur dihitung setelah lewat {nearestWorkplace.shiftEnd} (min. {nearestWorkplace.overtimeThresholdMinutes} mnt) · Mode{' '}
                {nearestWorkplace.overtimeMode === 'depnaker'
                  ? 'Depnaker 1.5x / 2x'
                  : 'Tarif Flat/Jam'}
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
