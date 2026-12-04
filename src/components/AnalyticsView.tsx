import React, { useState } from 'react';
import { RefreshCw, Gauge } from 'lucide-react';
import type { CarDeviceInfo, TelemetrySnapshot } from '../types/carPanel';
import { TelemetrySparkline } from './TelemetrySparkline';
import { CruiseHudOverlay } from './CruiseHudOverlay';

interface AnalyticsViewProps {
  device: CarDeviceInfo | null;
  telemetry: TelemetrySnapshot | null;
  history: TelemetrySnapshot[];
  isPolling: boolean;
  isCompact: boolean;
  onRefreshNow: () => void;
  onGoConnect: () => void;
}

export const AnalyticsView: React.FC<AnalyticsViewProps> = ({
  device,
  telemetry,
  history,
  isPolling,
  isCompact,
  onRefreshNow,
  onGoConnect,
}) => {
  const [hudOpen, setHudOpen] = useState(false);

  if (!device) {
    return (
      <div className="rounded-xl border border-emerald-500/25 bg-[#071309]/95 p-8 text-center">
        <h2 className="text-lg font-semibold text-[#00FF41]">
          No Car Panel in the Matrix Yet
        </h2>
        <p className="mt-2 text-xs sm:text-sm text-emerald-300/80 max-w-md mx-auto">
          We can&apos;t read your car&apos;s mind until you plug in USB, link Wi-Fi, or spawn a couch-mode demo panel.
        </p>
        <button
          type="button"
          onClick={onGoConnect}
          className="matrix-btn-primary mt-5 min-h-[44px] inline-flex items-center rounded-lg bg-[#00FF41] px-5 py-2 text-sm font-semibold text-[#030804]"
        >
          Connect Car Panel
        </button>
      </div>
    );
  }

  const cpuSeries = history.map((h) => h.cpuTotalPct);
  const tempSeries = history.map((h) => h.cpuTempC);
  const ramPct = telemetry ? Math.round((telemetry.ramUsedMb / Math.max(1, telemetry.ramTotalMb)) * 100) : 0;
  const storagePct = telemetry
    ? Math.round((telemetry.storageUsedGb / Math.max(0.1, telemetry.storageTotalGb)) * 100)
    : 0;

  const tempMood = !telemetry
    ? 'Reading...'
    : telemetry.cpuTempC >= 75
      ? 'Hotter than summer asphalt'
      : telemetry.cpuTempC >= 60
        ? 'Warm & vibing'
        : 'Cooler than Neo';

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="text-xs font-mono text-emerald-400">
            {device.brand} {device.model} · Android {device.androidVersion} · {device.abi}
          </div>
          <h1 className="mt-0.5 text-xl sm:text-2xl font-bold tracking-tight text-[#00FF41]">
            Car Brain &amp; Vitals
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setHudOpen(true)}
            className="matrix-btn-primary min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg bg-[#00FF41] px-4 py-2 text-xs font-bold text-[#030804] whitespace-nowrap shrink-0"
          >
            <Gauge className="h-4 w-4" />
            Launch Cruise HUD
          </button>
          <button
            type="button"
            onClick={onRefreshNow}
            className="matrix-btn min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg border border-emerald-500/40 bg-[#071309] px-4 py-2 text-xs font-medium text-[#00FF41] whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-4 w-4 ${isPolling ? 'animate-spin' : ''}`} />
            Refresh Vitals
          </button>
        </div>
      </div>

      <CruiseHudOverlay
        isOpen={hudOpen}
        device={device}
        telemetry={telemetry}
        onClose={() => setHudOpen(false)}
        onRefreshNow={onRefreshNow}
      />

      {/* Simple 4-card grid (2x2 on mobile, 4x1 on PC) */}
      <div className={`grid gap-3 ${isCompact ? 'grid-cols-2' : 'grid-cols-2 lg:grid-cols-4'}`}>
        <div className="rounded-xl border border-emerald-500/25 bg-[#071309]/95 p-4">
          <div className="text-xs text-emerald-400/80">CPU Brainpower</div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-[#00FF41]">
            {telemetry ? `${telemetry.cpuTotalPct}%` : '--'}
          </div>
          <div className="mt-1 text-[11px] font-mono text-emerald-300/70">
            {telemetry ? `${telemetry.cpuCorePcts.length} cores awake` : ''}
          </div>
        </div>

        <div className="rounded-xl border border-emerald-500/25 bg-[#071309]/95 p-4">
          <div className="text-xs text-emerald-400/80">Memory Used</div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-[#00FF41]">
            {telemetry ? `${ramPct}%` : '--'}
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-emerald-300/70">
            {telemetry ? `${(telemetry.ramUsedMb / 1024).toFixed(1)} / ${(telemetry.ramTotalMb / 1024).toFixed(1)} GB` : ''}
          </div>
        </div>

        <div className="rounded-xl border border-emerald-500/25 bg-[#071309]/95 p-4">
          <div className="text-xs text-emerald-400/80">Panel Temp</div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-[#00FF41]">
            {telemetry ? `${telemetry.cpuTempC.toFixed(1)}°C` : '--'}
          </div>
          <div className="mt-1 text-[11px] text-emerald-300/70 truncate">{tempMood}</div>
        </div>

        <div className="rounded-xl border border-emerald-500/25 bg-[#071309]/95 p-4">
          <div className="text-xs text-emerald-400/80">Power &amp; Flash</div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-[#00FF41]">
            {telemetry ? `${telemetry.batteryOrAccVoltageV.toFixed(1)}V` : '--'}
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-emerald-300/70">
            {telemetry ? `${storagePct}% disk full` : ''}
          </div>
        </div>
      </div>

      {/* Two clean live charts */}
      <div className={`grid gap-4 ${isCompact ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-2'}`}>
        <div className="rounded-xl border border-emerald-500/25 bg-[#071309]/95 p-4">
          <div className="mb-2 flex items-center justify-between text-xs font-mono">
            <span className="text-emerald-200">CPU Load History</span>
            <span className="text-[#00FF41] tabular-nums">{telemetry ? `${telemetry.cpuTotalPct}%` : '--'}</span>
          </div>
          <TelemetrySparkline
            values={cpuSeries}
            maxVal={100}
            unit="%"
            strokeColor="#00FF41"
            fillId="matrixCpuFill"
            height={80}
          />
        </div>

        <div className="rounded-xl border border-emerald-500/25 bg-[#071309]/95 p-4">
          <div className="mb-2 flex items-center justify-between text-xs font-mono">
            <span className="text-emerald-200">Thermal Curve</span>
            <span className="text-[#00FF41] tabular-nums">{telemetry ? `${telemetry.cpuTempC.toFixed(1)}°C` : '--'}</span>
          </div>
          <TelemetrySparkline
            values={tempSeries}
            maxVal={95}
            minVal={20}
            unit="°C"
            strokeColor="#22C55E"
            fillId="matrixTempFill"
            height={80}
          />
        </div>
      </div>

      {/* Clean Specs + Top Apps */}
      <div className={`grid gap-4 ${isCompact ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-2'}`}>
        <div className="rounded-xl border border-emerald-500/25 bg-[#071309]/95 p-4">
          <h2 className="text-sm font-semibold text-[#00FF41] mb-3">Hardware Cheat Sheet</h2>
          <dl className="divide-y divide-emerald-500/15 text-xs font-mono">
            <div className="py-2 flex justify-between gap-2">
              <dt className="text-emerald-400/80">Chipset</dt>
              <dd className="text-right text-emerald-100 truncate">{device.socHardware}</dd>
            </div>
            <div className="py-2 flex justify-between gap-2">
              <dt className="text-emerald-400/80">Screen</dt>
              <dd className="text-right tabular-nums text-emerald-100">
                {device.resolution} · {device.densityDpi} dpi
              </dd>
            </div>
            <div className="py-2 flex justify-between gap-2">
              <dt className="text-emerald-400/80">ABIs</dt>
              <dd className="text-right text-emerald-100">{device.supportedAbis.join(', ')}</dd>
            </div>
            <div className="py-2 flex justify-between gap-2">
              <dt className="text-emerald-400/80">Wi-Fi</dt>
              <dd className="text-right tabular-nums text-emerald-100">
                {telemetry ? `${telemetry.wifiSsid} (${telemetry.wifiRssiDbm} dBm)` : '--'}
              </dd>
            </div>
          </dl>
        </div>

        <div className="rounded-xl border border-emerald-500/25 bg-[#071309]/95 p-4">
          <h2 className="text-sm font-semibold text-[#00FF41] mb-3">Who&apos;s Eating the RAM?</h2>
          <div className="divide-y divide-emerald-500/15 text-xs font-mono">
            {(telemetry?.topProcesses || []).length === 0 ? (
              <div className="py-6 text-center text-emerald-400/70">Waiting for process sniff...</div>
            ) : (
              telemetry!.topProcesses.slice(0, 5).map((proc) => (
                <div key={proc.pid} className="py-2 flex items-center justify-between gap-3">
                  <span className="truncate text-emerald-100">{proc.name}</span>
                  <span className="shrink-0 tabular-nums text-[#00FF41]">
                    {proc.cpuPct.toFixed(1)}% · {proc.memMb}MB
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
