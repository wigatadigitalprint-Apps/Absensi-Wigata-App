import { useCallback, useEffect, useRef, useState } from 'react';
import type { GpsPositionState } from '../types/attendance';

export type GeoPermissionState =
  | 'granted'
  | 'prompt'
  | 'denied'
  | 'unsupported'
  | 'unknown';

export type DeviceKind = 'ios' | 'android' | 'desktop';

export function detectDeviceKind(): DeviceKind {
  if (typeof navigator === 'undefined') return 'desktop';
  const ua = navigator.userAgent.toLowerCase();
  if (/iphone|ipad|ipod/.test(ua)) return 'ios';
  if (/android/.test(ua)) return 'android';
  return 'desktop';
}

export function isRunningInIframe(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

function getSinglePosition(
  options: PositionOptions
): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, options);
  });
}

/**
 * Mengambil koordinat GPS secara adaptif untuk semua perangkat:
 * 1. Mencoba akurasi tinggi (GPS satelit).
 * 2. Jika timeout / sinyal satelit lemah di dalam ruangan, otomatis fallback ke jaringan/Wi-Fi.
 */
export async function requestAccuratePosition(): Promise<GpsPositionState> {
  if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
    throw {
      code: 0,
      message: 'Perangkat atau browser ini tidak mendukung fitur lokasi GPS.',
    };
  }

  if (typeof window !== 'undefined' && !window.isSecureContext) {
    throw {
      code: 0,
      message: 'Akses GPS memerlukan koneksi aman (HTTPS).',
    };
  }

  try {
    const pos = await getSinglePosition({
      enableHighAccuracy: true,
      timeout: 8000,
      maximumAge: 15000,
    });
    return {
      latitude: pos.coords.latitude,
      longitude: pos.coords.longitude,
      accuracy: pos.coords.accuracy,
      timestamp: pos.timestamp,
    };
  } catch (err) {
    const geoErr = err as GeolocationPositionError;
    // Jika ditolak user, langsung lempar agar tidak retry sia-sia
    if (geoErr && geoErr.code === 1) {
      throw err;
    }
    // Fallback mode jaringan/Wi-Fi untuk di dalam gedung atau perangkat desktop
    const fallbackPos = await getSinglePosition({
      enableHighAccuracy: false,
      timeout: 12000,
      maximumAge: 60000,
    });
    return {
      latitude: fallbackPos.coords.latitude,
      longitude: fallbackPos.coords.longitude,
      accuracy: fallbackPos.coords.accuracy,
      timestamp: fallbackPos.timestamp,
    };
  }
}

export function getDeviceLocationHelpText(
  deviceKind: DeviceKind,
  inIframe: boolean
): string {
  if (inIframe) {
    return 'Jika halaman dibuka di dalam jendela preview dan izin lokasi terblokir, buka URL aplikasi langsung di browser HP (Chrome/Safari) atau instal sebagai aplikasi HP.';
  }
  if (deviceKind === 'ios') {
    return 'Di iPhone/iPad: buka Pengaturan > Privasi & Keamanan > Layanan Lokasi (pastikan Nyala), lalu pilih Safari / Situs Web Safari > Saat Menggunakan App.';
  }
  if (deviceKind === 'android') {
    return 'Di HP Android: ketuk ikon gembok/setelan di sebelah alamat web Chrome > Izin (Permissions) > Lokasi > Izinkan, serta pastikan GPS/Lokasi HP aktif.';
  }
  return 'Di Browser Komputer: klik ikon gembok/setelan di bilah alamat URL > Izin Lokasi > Izinkan, lalu klik Muat Ulang GPS.';
}

export function useDeviceGeolocation() {
  const [gps, setGps] = useState<GpsPositionState | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [permissionState, setPermissionState] =
    useState<GeoPermissionState>('unknown');

  const deviceKind = detectDeviceKind();
  const inIframe = isRunningInIframe();
  const watchIdRef = useRef<number | null>(null);

  const startWatch = useCallback(() => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) return;
    if (watchIdRef.current !== null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        setGps({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
          timestamp: pos.timestamp,
        });
        setPermissionState('granted');
        setError(null);
        setLoading(false);
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setPermissionState('denied');
        }
      },
      { enableHighAccuracy: true, maximumAge: 15000 }
    );
  }, []);

  const requestGps = useCallback(async () => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setPermissionState('unsupported');
      setError('Perangkat atau browser ini tidak mendukung GPS.');
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const pos = await requestAccuratePosition();
      setGps(pos);
      setPermissionState('granted');
      setError(null);
      startWatch();
    } catch (err) {
      const geoErr = err as { code?: number; message?: string };
      if (geoErr?.code === 1) {
        setPermissionState('denied');
        setError('Izin lokasi GPS ditolak oleh perangkat atau browser.');
      } else if (geoErr?.code === 2) {
        setError(
          'Sinyal lokasi tidak tersedia. Pastikan GPS/Layanan Lokasi pada perangkat sudah dinyalakan.'
        );
      } else if (geoErr?.code === 3) {
        setError(
          'Waktu pencarian lokasi habis. Pastikan GPS aktif lalu ketuk Muat Ulang GPS.'
        );
      } else {
        setError(geoErr?.message || 'Gagal membaca lokasi perangkat.');
      }
    } finally {
      setLoading(false);
    }
  }, [startWatch]);

  useEffect(() => {
    let mounted = true;
    let permStatus: PermissionStatus | null = null;

    async function init() {
      if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
        if (mounted) {
          setPermissionState('unsupported');
          setError('Perangkat atau browser ini tidak mendukung GPS.');
          setLoading(false);
        }
        return;
      }

      if (navigator.permissions && navigator.permissions.query) {
        try {
          permStatus = await navigator.permissions.query({ name: 'geolocation' });
          if (!mounted) return;
          setPermissionState(permStatus.state as GeoPermissionState);

          permStatus.onchange = () => {
            if (!mounted || !permStatus) return;
            const nextState = permStatus.state as GeoPermissionState;
            setPermissionState(nextState);
            if (nextState === 'granted') {
              requestGps();
            } else if (nextState === 'denied') {
              setError('Izin lokasi GPS ditolak oleh perangkat atau browser.');
            }
          };

          if (permStatus.state === 'denied') {
            setError('Izin lokasi GPS diblokir di perangkat/browser ini.');
            setLoading(false);
            return;
          }
        } catch {
          // Safari versi tertentu tidak mendukung permissions.query('geolocation')
        }
      }

      // Di iOS Safari, auto-call tetap dicoba, namun jika butuh gesture pengguna, tombol aktifkan tersedia
      requestGps();
    }

    init();

    return () => {
      mounted = false;
      if (permStatus) {
        permStatus.onchange = null;
      }
      if (watchIdRef.current !== null && 'geolocation' in navigator) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
    };
  }, [requestGps]);

  return {
    gps,
    loading,
    error,
    permissionState,
    deviceKind,
    inIframe,
    requestGps,
  };
}
