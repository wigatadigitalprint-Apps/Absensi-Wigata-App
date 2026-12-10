import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  Check,
  Copy,
  Download,
  Maximize2,
  MapPin,
  Plus,
  Printer,
  QrCode,
  Settings2,
  X,
} from 'lucide-react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import type { Workplace } from '../types/attendance';
import { pad2, sanitizeIdSegment } from '../utils/attendanceMath';
import { requestAccuratePosition } from '../hooks/useDeviceGeolocation';

interface OfficeQrShowcaseProps {
  workplaces: Workplace[];
  currentUserUid: string;
  onOpenManageWorkplaces: () => void;
  onCreatedWorkplace: (msg: string) => void;
}

export function OfficeQrShowcase({
  workplaces,
  currentUserUid,
  onOpenManageWorkplaces,
  onCreatedWorkplace,
}: OfficeQrShowcaseProps) {
  const activeWorkplaces = workplaces.filter((w) => w.isActive);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [kioskOpen, setKioskOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [now, setNow] = useState(() => new Date());

  const [quickName, setQuickName] = useState('Kantor Wigata Present');
  const [creating, setCreating] = useState(false);

  const selectedWorkplace =
    activeWorkplaces.find((w) => w.id === 'wigata_main_qr') ||
    activeWorkplaces[0] ||
    workplaces[0] ||
    null;

  useEffect(() => {
    if (!selectedWorkplace) {
      setQrDataUrl('');
      return;
    }
    let cancelled = false;
    QRCode.toDataURL(`HADIRQR:${selectedWorkplace.qrToken}`, {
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
  }, [selectedWorkplace]);

  useEffect(() => {
    if (!kioskOpen) return;
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, [kioskOpen]);

  const handleQuickCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      let lat = -6.2088;
      let lng = 106.8456;
      try {
        const pos = await requestAccuratePosition();
        lat = Number(pos.latitude.toFixed(6));
        lng = Number(pos.longitude.toFixed(6));
      } catch {
        // Tetap buat 1 QR utama meski GPS perangkat tidak aktif
      }

      const wpId = 'wigata_main_qr';
      const qrToken = `WIGATA_${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
      const nameClean = quickName.trim().slice(0, 120) || 'Kantor Wigata Present';

      await setDoc(doc(db, 'workplaces', wpId), {
        name: nameClean,
        address: 'Lokasi Kerja Utama',
        latitude: lat,
        longitude: lng,
        radiusMeters: 150,
        qrToken,
        shiftStart: '08:00',
        shiftEnd: '17:00',
        lateGraceMinutes: 15,
        overtimeThresholdMinutes: 15,
        overtimeHourlyRate: 25000,
        overtimeMode: 'depnaker',
        requireGpsRadius: false,
        isActive: true,
        createdBy: currentUserUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }).catch((err) =>
        handleFirestoreError(err, OperationType.CREATE, `workplaces/${wpId}`)
      );

      onCreatedWorkplace(
        `1 QR Utama "${nameClean}" siap di-scan untuk absen berangkat dan pulang.`
      );
    } finally {
      setCreating(false);
    }
  };

  const handleDownload = () => {
    if (!qrDataUrl || !selectedWorkplace) return;
    const a = document.createElement('a');
    a.href = qrDataUrl;
    a.download = `QR_Absen_${sanitizeIdSegment(selectedWorkplace.name)}.png`;
    a.click();
  };

  const handleCopy = async () => {
    if (!selectedWorkplace) return;
    await navigator.clipboard.writeText(`HADIRQR:${selectedWorkplace.qrToken}`);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  if (!selectedWorkplace) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-1.5 max-w-xl">
            <div className="flex items-center gap-2 text-blue-700">
              <QrCode className="w-5 h-5" />
              <h2 className="text-base font-semibold text-slate-900">
                QR Code Utama Admin (Berangkat & Pulang)
              </h2>
            </div>
            <p className="text-sm text-slate-600">
              Buat 1 QR Code resmi untuk di-scan seluruh karyawan saat absen berangkat maupun absen pulang.
            </p>
          </div>

          <form
            onSubmit={handleQuickCreate}
            className="flex flex-col sm:flex-row items-stretch sm:items-end gap-3"
          >
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Nama Kantor / Usaha
              </label>
              <input
                type="text"
                required
                maxLength={120}
                value={quickName}
                onChange={(e) => setQuickName(e.target.value)}
                className="w-full sm:w-56 px-3 py-2 text-sm border border-slate-200 rounded-xl"
              />
            </div>
            <button
              type="submit"
              disabled={creating}
              className="min-h-[40px] inline-flex items-center justify-center gap-2 px-5 py-2 bg-blue-700 text-white text-xs font-semibold rounded-xl hover:bg-blue-800 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>{creating ? 'Membuat QR...' : 'Buat 1 QR Utama'}</span>
            </button>
          </form>
        </div>
      </div>
    );
  }

  const clockStr = `${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`;

  return (
    <>
      <div className="bg-white border border-slate-200 rounded-2xl p-6 no-print">
        <div className="flex flex-col md:flex-row items-center md:items-stretch gap-6">
          <div className="w-52 shrink-0 bg-slate-50 border border-slate-200 rounded-2xl p-3 flex flex-col items-center justify-center">
            {qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt={`QR Absensi ${selectedWorkplace.name}`}
                className="w-44 h-44 object-contain rounded-xl bg-white p-1"
                referrerPolicy="no-referrer"
              />
            ) : (
              <div className="w-44 h-44 bg-slate-100 rounded-xl animate-pulse" />
            )}
            <span className="mt-2 text-[11px] font-mono-tabular text-slate-600">
              HADIRQR:{selectedWorkplace.qrToken}
            </span>
          </div>

          <div className="flex-1 min-w-0 flex flex-col justify-between gap-4 text-center md:text-left">
            <div className="space-y-2">
              <div className="flex items-center justify-center md:justify-start gap-2">
                <QrCode className="w-4 h-4 text-blue-700 shrink-0" />
                <h2 className="text-base font-semibold text-slate-900">
                  QR Code Utama Admin (Absen Berangkat & Pulang)
                </h2>
              </div>

              <p className="text-sm text-slate-600">
                Cukup gunakan <strong>1 QR Code</strong> ini untuk seluruh karyawan. Tampilkan di monitor atau cetak sebagai poster—karyawan tinggal scan QR yang sama saat jam berangkat dan jam pulang.
              </p>

              <div className="flex flex-wrap items-center justify-center md:justify-start gap-3 text-xs text-slate-500 font-mono-tabular pt-1">
                <span className="inline-flex items-center gap-1 text-slate-700 font-sans font-medium">
                  <MapPin className="w-3.5 h-3.5 text-blue-700" />
                  {selectedWorkplace.name}
                </span>
                <span aria-hidden="true">·</span>
                <span>Shift {selectedWorkplace.shiftStart}–{selectedWorkplace.shiftEnd}</span>
                <span aria-hidden="true">·</span>
                <span>Masuk & Pulang dalam 1 QR</span>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-center md:justify-start gap-2.5 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setKioskOpen(true)}
                className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 bg-blue-700 text-white text-xs font-semibold rounded-xl hover:bg-blue-800 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Maximize2 className="w-4 h-4" />
                <span>Layar Kiosk QR (Perbesar)</span>
              </button>

              <button
                type="button"
                onClick={handleDownload}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-900 text-white text-xs font-medium rounded-xl hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download QR</span>
              </button>

              <button
                type="button"
                onClick={() => window.print()}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-100 text-slate-700 text-xs font-medium rounded-xl hover:bg-slate-200 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Cetak</span>
              </button>

              <button
                type="button"
                onClick={handleCopy}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-100 text-slate-700 text-xs font-medium rounded-xl hover:bg-slate-200 transition-colors cursor-pointer whitespace-nowrap"
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-700" />
                    <span>Kode Tersalin</span>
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
                onClick={onOpenManageWorkplaces}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-blue-700 hover:bg-blue-50 rounded-xl transition-colors cursor-pointer whitespace-nowrap"
              >
                <Settings2 className="w-3.5 h-3.5" />
                <span>Pengaturan QR & Shift</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {kioskOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/95 text-white flex flex-col items-center justify-center p-6 no-print"
          role="dialog"
          aria-modal="true"
          aria-label="Layar Kiosk QR Absensi"
        >
          <button
            type="button"
            onClick={() => setKioskOpen(false)}
            className="absolute top-5 right-5 inline-flex items-center gap-2 px-4 py-2 bg-slate-800 hover:bg-slate-700 text-white text-xs font-medium rounded-xl cursor-pointer"
          >
            <X className="w-4 h-4" />
            <span>Tutup Layar Kiosk</span>
          </button>

          <div className="max-w-md w-full bg-white text-slate-900 rounded-3xl p-8 text-center space-y-5 shadow-2xl">
            <div>
              <p className="text-xs font-semibold text-blue-700">
                WIGATA PRESENT · 1 QR BERANGKAT & PULANG
              </p>
              <h2 className="text-2xl font-bold text-slate-900 mt-1">
                {selectedWorkplace.name}
              </h2>
              <p className="text-3xl font-bold font-mono-tabular text-slate-900 mt-2">
                {clockStr}
              </p>
            </div>

            {qrDataUrl && (
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 inline-block">
                <img
                  src={qrDataUrl}
                  alt={`QR Kiosk ${selectedWorkplace.name}`}
                  className="w-72 h-72 mx-auto"
                  referrerPolicy="no-referrer"
                />
              </div>
            )}

            <div className="space-y-1 text-xs text-slate-600">
              <p className="font-medium text-slate-800">
                Scan QR ini untuk Absen Berangkat maupun Absen Pulang
              </p>
              <p className="font-mono-tabular">
                Shift {selectedWorkplace.shiftStart}–{selectedWorkplace.shiftEnd}
              </p>
            </div>
          </div>
        </div>
      )}

      {qrDataUrl && (
        <div className="hidden print-only p-10 text-center border-2 border-slate-900 rounded-3xl max-w-md mx-auto my-8">
          <p className="text-sm font-semibold text-blue-700">QR ABSENSI RESMI</p>
          <h1 className="text-2xl font-bold text-slate-900 mt-1">{selectedWorkplace.name}</h1>
          <p className="text-xs text-slate-600 mt-1">{selectedWorkplace.address}</p>
          <img
            src={qrDataUrl}
            alt={`Poster QR ${selectedWorkplace.name}`}
            className="w-64 h-64 mx-auto my-6"
          />
          <p className="text-xs font-mono-tabular text-slate-700">
            Kode: HADIRQR:{selectedWorkplace.qrToken}
          </p>
          <p className="text-xs text-slate-500 mt-2">
            Scan 1 QR ini lewat aplikasi Wigata Present untuk Absen Berangkat dan Absen Pulang.
          </p>
        </div>
      )}
    </>
  );
}
