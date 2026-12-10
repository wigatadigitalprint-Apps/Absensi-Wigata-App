import { MapPin, Navigation } from 'lucide-react';
import type { GpsPositionState, Workplace } from '../types/attendance';
import { calculateDistanceMeters } from '../utils/attendanceMath';

interface GpsRadarMapProps {
  gps: GpsPositionState | null;
  workplace: Workplace | null;
}

export function GpsRadarMap({ gps, workplace }: GpsRadarMapProps) {
  const distanceMeters =
    gps && workplace
      ? calculateDistanceMeters(
          gps.latitude,
          gps.longitude,
          workplace.latitude,
          workplace.longitude
        )
      : null;

  const isInsideRadius =
    distanceMeters !== null && workplace
      ? distanceMeters <= workplace.radiusMeters
      : false;

  // Hitung offset visual relatif dalam kotak radar (-75..+75 px dari pusat)
  let userOffsetX = 0;
  let userOffsetY = 0;
  if (gps && workplace) {
    const latDiffMeters = (gps.latitude - workplace.latitude) * 111320;
    const lngDiffMeters =
      (gps.longitude - workplace.longitude) *
      111320 *
      Math.cos((workplace.latitude * Math.PI) / 180);
    const scaleRadius = Math.max(workplace.radiusMeters * 1.35, 100);
    const pxPerMeter = 68 / scaleRadius;
    userOffsetX = Math.max(-88, Math.min(88, lngDiffMeters * pxPerMeter));
    userOffsetY = Math.max(-68, Math.min(68, -latDiffMeters * pxPerMeter));
  }

  return (
    <div className="bg-slate-900 text-white rounded-2xl p-4 overflow-hidden relative">
      <div className="flex items-center justify-between gap-3 mb-3">
        <div className="flex items-center gap-2 min-w-0">
          <Navigation className="w-4 h-4 text-blue-400 shrink-0" />
          <span className="text-xs font-medium text-slate-200 truncate">
            {workplace ? `Geofence · ${workplace.name}` : 'Radar Geofence GPS'}
          </span>
        </div>
        {workplace && (
          <span className="text-xs font-mono-tabular text-slate-300 whitespace-nowrap shrink-0">
            Batas {workplace.radiusMeters} m
          </span>
        )}
      </div>

      <div className="w-full h-44 bg-slate-950/70 border border-slate-800 rounded-xl relative flex items-center justify-center">
        <svg
          viewBox="-120 -90 240 180"
          className="w-full h-full"
          aria-label="Visualisasi posisi GPS terhadap radius kantor"
        >
          {/* Grid garis koordinat */}
          <line x1="-120" y1="0" x2="120" y2="0" stroke="#1e293b" strokeWidth="1" />
          <line x1="0" y1="-90" x2="0" y2="90" stroke="#1e293b" strokeWidth="1" />
          <circle cx="0" cy="0" r="34" fill="none" stroke="#1e293b" strokeWidth="1" strokeDasharray="3 3" />

          {/* Lingkaran radius kantor */}
          <circle
            cx="0"
            cy="0"
            r="68"
            fill={isInsideRadius ? 'rgba(22, 163, 74, 0.14)' : 'rgba(59, 130, 246, 0.12)'}
            stroke={isInsideRadius ? '#22c55e' : '#3b82f6'}
            strokeWidth="1.5"
            strokeDasharray="4 3"
          />

          {/* Titik Pusat Kantor */}
          <circle cx="0" cy="0" r="6" fill="#3b82f6" stroke="#ffffff" strokeWidth="2" />

          {/* Garis jarak ke pengguna */}
          {gps && workplace && (
            <line
              x1="0"
              y1="0"
              x2={userOffsetX}
              y2={userOffsetY}
              stroke={isInsideRadius ? '#4ade80' : '#f87171'}
              strokeWidth="1.5"
              strokeDasharray="2 2"
            />
          )}

          {/* Titik Pengguna */}
          {gps && (
            <g transform={`translate(${userOffsetX}, ${userOffsetY})`}>
              <circle
                cx="0"
                cy="0"
                r="11"
                fill={isInsideRadius ? 'rgba(74, 222, 128, 0.25)' : 'rgba(248, 113, 113, 0.25)'}
              />
              <circle
                cx="0"
                cy="0"
                r="5"
                fill={isInsideRadius ? '#22c55e' : '#ef4444'}
                stroke="#ffffff"
                strokeWidth="1.5"
              />
            </g>
          )}
        </svg>

        <div className="absolute bottom-2.5 left-3 right-3 flex items-center justify-between text-[11px] font-mono-tabular text-slate-300">
          <span className="truncate">
            {gps
              ? `${gps.latitude.toFixed(6)}, ${gps.longitude.toFixed(6)}`
              : 'GPS belum aktif (scan QR tetap bisa)'}
          </span>
          {gps && (
            <span className="text-slate-400 whitespace-nowrap shrink-0">
              Akurasi ±{Math.round(gps.accuracy)} m
            </span>
          )}
        </div>
      </div>

      <div className="mt-3 flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-1.5 text-slate-300 min-w-0">
          <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <span className="truncate">
            {workplace ? workplace.address || `${workplace.latitude.toFixed(5)}, ${workplace.longitude.toFixed(5)}` : 'Pilih lokasi kerja'}
          </span>
        </div>
        {distanceMeters !== null && (
          <span
            className={`font-mono-tabular font-medium whitespace-nowrap shrink-0 ${
              isInsideRadius ? 'text-emerald-400' : 'text-amber-400'
            }`}
          >
            Jarak: {distanceMeters} m ({isInsideRadius ? 'Dalam Radius' : 'Di Luar Radius'})
          </span>
        )}
      </div>
    </div>
  );
}
