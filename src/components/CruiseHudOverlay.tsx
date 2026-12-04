import React, { useEffect, useState } from 'react';
import { X, RefreshCw, Gauge, Cpu, Thermometer, Zap } from 'lucide-react';
import type { CarDeviceInfo, TelemetrySnapshot } from '../types/carPanel';

interface CruiseHudOverlayProps {
  isOpen: boolean;
  device: CarDeviceInfo;
  telemetry: TelemetrySnapshot | null;
  onClose: () => void;
  onRefreshNow: () => void;
}

export const CruiseHudOverlay: React.FC<CruiseHudOverlayProps> = ({
  isOpen,
  device,
  telemetry,
  onClose,
  onRefreshNow,
}) => {
  const [clock, setClock] = useState(() => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));

  useEffect(() => {
    if (!isOpen) return;
    const timer = setInterval(() => {
      setClock(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
    }, 1000);
    return () => clearInterval(timer);
  }, [isOpen]);

  if (!isOpen) return null;

  const cpu = telemetry ? Math.round(telemetry.cpuTotalPct) : 0;
  const ramPct = telemetry ? Math.round((telemetry.ramUsedMb / Math.max(1, telemetry.ramTotalMb)) * 100) : 0;
  const tempC = telemetry ? telemetry.cpuTempC.toFixed(1) : '--';
  const volts = telemetry ? telemetry.batteryOrAccVoltageV.toFixed(1) : '--';

  const statusQuip = !telemetry
    ? 'CALIBRATING SENSORS...'
    : telemetry.cpuTempC >= 75
      ? 'SPICY SILICON · CRANK THE A/C'
      : cpu >= 75
        ? 'HYPERDRIVE · APPS RUNNING HOT'
        : 'CRUISING SMOOTH · MATRIX STABLE';

  return (
    <div
      className="fixed inset-0 z-50 bg-[#020603]/98 backdrop-blur-md p-4 sm:p-8 flex flex-col justify-between overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Cyber Cruise HUD"
    >
      {/* HUD Top Strip */}
      <div className="flex items-center justify-between gap-4 border-b border-[#00FF41]/35 pb-4">
        <div className="font-mono">
          <div className="text-xs text-[#00FF41] tracking-widest">MATRIX CRUISE HUD</div>
          <div className="text-base sm:text-xl font-bold text-emerald-50">
            {device.brand} {device.model} · {device.transport.toUpperCase()}
          </div>
        </div>

        <div className="flex items-center gap-3">
          <div className="text-right font-mono hidden sm:block">
            <div className="text-2xl font-bold tabular-nums text-[#00FF41]">{clock}</div>
            <div className="text-[11px] text-emerald-400/80">{statusQuip}</div>
          </div>

          <button
            type="button"
            onClick={onRefreshNow}
            aria-label="Refresh HUD vitals"
            className="matrix-btn min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-[#00FF41]/50 bg-[#071309] text-[#00FF41]"
          >
            <RefreshCw className="h-5 w-5" />
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="Exit Cruise HUD"
            className="matrix-btn min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-[#00FF41] bg-[#00FF41] px-4 py-2 text-xs font-bold text-[#030804]"
          >
            <X className="h-4 w-4" />
            Exit HUD
          </button>
        </div>
      </div>

      {/* Big High-Contrast Phosphor Gauge Tiles */}
      <div className="my-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
        <div className="matrix-card rounded-2xl border border-[#00FF41]/45 bg-[#071309] p-6 flex flex-col justify-between gap-4 shadow-[0_0_28px_rgba(0,255,65,0.12)]">
          <div className="flex items-center justify-between text-xs font-mono text-emerald-300">
            <span>CPU LOAD</span>
            <Cpu className="h-5 w-5 text-[#00FF41]" />
          </div>
          <div className="text-5xl sm:text-6xl font-bold font-mono tabular-nums text-[#00FF41]">
            {cpu}%
          </div>
          <div className="h-2.5 w-full rounded-full bg-[#030804] border border-emerald-500/30 overflow-hidden">
            <div
              className="h-full bg-[#00FF41] transition-all duration-300"
              style={{ width: `${Math.min(100, cpu)}%` }}
            />
          </div>
        </div>

        <div className="matrix-card rounded-2xl border border-[#00FF41]/45 bg-[#071309] p-6 flex flex-col justify-between gap-4 shadow-[0_0_28px_rgba(0,255,65,0.12)]">
          <div className="flex items-center justify-between text-xs font-mono text-emerald-300">
            <span>RAM PRESSURE</span>
            <Gauge className="h-5 w-5 text-[#00FF41]" />
          </div>
          <div className="text-5xl sm:text-6xl font-bold font-mono tabular-nums text-[#00FF41]">
            {ramPct}%
          </div>
          <div className="h-2.5 w-full rounded-full bg-[#030804] border border-emerald-500/30 overflow-hidden">
            <div
              className="h-full bg-[#00FF41] transition-all duration-300"
              style={{ width: `${Math.min(100, ramPct)}%` }}
            />
          </div>
        </div>

        <div className="matrix-card rounded-2xl border border-[#00FF41]/45 bg-[#071309] p-6 flex flex-col justify-between gap-4 shadow-[0_0_28px_rgba(0,255,65,0.12)]">
          <div className="flex items-center justify-between text-xs font-mono text-emerald-300">
            <span>CORE TEMP</span>
            <Thermometer className="h-5 w-5 text-[#00FF41]" />
          </div>
          <div className="text-5xl sm:text-6xl font-bold font-mono tabular-nums text-[#00FF41]">
            {tempC}°
          </div>
          <div className="text-xs font-mono text-emerald-300/80">
            Celsius thermal probe
          </div>
        </div>

        <div className="matrix-card rounded-2xl border border-[#00FF41]/45 bg-[#071309] p-6 flex flex-col justify-between gap-4 shadow-[0_0_28px_rgba(0,255,65,0.12)]">
          <div className="flex items-center justify-between text-xs font-mono text-emerald-300">
            <span>ACC VOLTAGE</span>
            <Zap className="h-5 w-5 text-[#00FF41]" />
          </div>
          <div className="text-5xl sm:text-6xl font-bold font-mono tabular-nums text-[#00FF41]">
            {volts}V
          </div>
          <div className="text-xs font-mono text-emerald-300/80 truncate">
            {telemetry ? `${telemetry.wifiSsid} (${telemetry.wifiRssiDbm} dBm)` : 'Checking bus...'}
          </div>
        </div>
      </div>

      {/* HUD Bottom Strip */}
      <div className="border-t border-[#00FF41]/30 pt-4 flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-emerald-400/85">
        <span>{statusQuip}</span>
        <span>
          Android {device.androidVersion} · {device.resolution} · {device.abi}
        </span>
      </div>
    </div>
  );
};
