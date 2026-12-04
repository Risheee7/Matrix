import React, { useState } from 'react';
import { Usb, Wifi, MonitorSmartphone, ArrowRight, AlertCircle, CheckCircle2, KeyRound } from 'lucide-react';
import type { CarDeviceInfo } from '../types/carPanel';
import {
  VIRTUAL_HEAD_UNIT_PRESETS,
  VirtualHeadUnitDriver,
  WebUsbPanelDriver,
  WirelessPanelDriver,
  type CarPanelDriver,
} from '../lib/telemetryCollector';
import { WebUsbAdbClient, isWebUsbSupported } from '../lib/webUsbAdb';

interface ConnectionViewProps {
  connectedDevice: CarDeviceInfo | null;
  isCompact: boolean;
  onConnected: (driver: CarPanelDriver, device: CarDeviceInfo) => void;
  onDisconnect: () => void;
  onOpenAnalytics: () => void;
}

export const ConnectionView: React.FC<ConnectionViewProps> = ({
  connectedDevice,
  isCompact,
  onConnected,
  onDisconnect,
  onOpenAnalytics,
}) => {
  const [wirelessTarget, setWirelessTarget] = useState('192.168.43.1:5555');
  const [showPairing, setShowPairing] = useState(false);
  const [pairTarget, setPairTarget] = useState('192.168.1.50:37123');
  const [pairCode, setPairCode] = useState('');
  const [selectedVirtualId, setSelectedVirtualId] = useState(VIRTUAL_HEAD_UNIT_PRESETS[0].id);

  const [busyMode, setBusyMode] = useState<'usb' | 'wireless' | 'pair' | 'virtual' | null>(null);
  const [statusMessage, setStatusMessage] = useState<{ type: 'info' | 'error' | 'success'; text: string } | null>(null);

  const webUsbAvailable = isWebUsbSupported();

  const handleUsbConnect = async () => {
    setBusyMode('usb');
    setStatusMessage({ type: 'info', text: 'Pick your car head unit in the browser USB popup...' });
    try {
      const client = await WebUsbAdbClient.requestAndConnect(() => {
        setStatusMessage({
          type: 'info',
          text: 'Look at your dashboard screen and tap "Allow USB debugging"!',
        });
      });
      const driver = new WebUsbPanelDriver(client, client.banner || 'usb-car-panel');
      const info = await driver.getDeviceInfo();
      setStatusMessage({ type: 'success', text: `Jacked into ${info.model} (Android ${info.androidVersion}) over USB!` });
      onConnected(driver, info);
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'USB connection got ghosted by the car.',
      });
    } finally {
      setBusyMode(null);
    }
  };

  const handleWirelessPair = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyMode('pair');
    setStatusMessage(null);
    try {
      const res = await fetch('/api/adb/pair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target: pairTarget, pairingCode: pairCode }),
      });
      const data = (await res.json()) as { ok?: boolean; output?: string; error?: string };
      if (!res.ok) throw new Error(data.error || 'Pairing failed');
      setStatusMessage({ type: 'success', text: data.output || 'Paired! Now hit Connect Wi-Fi below.' });
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Wireless pairing failed.',
      });
    } finally {
      setBusyMode(null);
    }
  };

  const handleWirelessConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyMode('wireless');
    setStatusMessage({ type: 'info', text: `Knocking on ${wirelessTarget} over Wi-Fi...` });
    try {
      const res = await fetch('/api/adb/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target: wirelessTarget }),
      });
      const data = (await res.json()) as { target?: string; error?: string };
      if (!res.ok || !data.target) {
        throw new Error(data.error || 'Wireless ADB connection failed');
      }
      const driver = new WirelessPanelDriver(data.target);
      const info = await driver.getDeviceInfo();
      setStatusMessage({ type: 'success', text: `Wirelessly linked to ${info.model} (${data.target}).` });
      onConnected(driver, info);
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Wireless ADB connection failed.',
      });
    } finally {
      setBusyMode(null);
    }
  };

  const handleVirtualConnect = async () => {
    setBusyMode('virtual');
    setStatusMessage(null);
    try {
      const preset = VIRTUAL_HEAD_UNIT_PRESETS.find((p) => p.id === selectedVirtualId) || VIRTUAL_HEAD_UNIT_PRESETS[0];
      const driver = new VirtualHeadUnitDriver(preset);
      const info = await driver.getDeviceInfo();
      setStatusMessage({ type: 'success', text: `Loaded pretend car: ${info.model}. Zero actual gasoline burned.` });
      onConnected(driver, info);
    } finally {
      setBusyMode(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#00FF41]">
            Plug Into Your Car&apos;s Matrix
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-emerald-300/80 max-w-xl">
            Take the red pill (USB cable) or the blue pill (Wi-Fi hotspot). Or test-drive a fake car panel right from your couch.
          </p>
        </div>

        {connectedDevice && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onOpenAnalytics}
              className="matrix-btn-primary min-h-[44px] inline-flex items-center gap-2 rounded-lg bg-[#00FF41] px-4 py-2 text-sm font-semibold text-[#030804] whitespace-nowrap shrink-0"
            >
              See Car Stats
              <ArrowRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onDisconnect}
              className="matrix-btn min-h-[44px] inline-flex items-center rounded-lg border border-emerald-500/40 px-4 py-2 text-sm font-medium text-emerald-200 whitespace-nowrap shrink-0"
            >
              Unplug
            </button>
          </div>
        )}
      </div>

      {statusMessage && (
        <div
          role="status"
          className={`flex items-start gap-2.5 rounded-lg border p-3.5 text-xs sm:text-sm ${
            statusMessage.type === 'error'
              ? 'border-red-500/40 bg-red-950/30 text-red-300'
              : statusMessage.type === 'success'
                ? 'border-[#00FF41]/50 bg-emerald-950/40 text-[#00FF41]'
                : 'border-emerald-500/30 bg-[#071309] text-emerald-200'
          }`}
        >
          {statusMessage.type === 'error' ? (
            <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
          ) : (
            <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0" />
          )}
          <span>{statusMessage.text}</span>
        </div>
      )}

      {connectedDevice && (
        <div className="rounded-xl border border-[#00FF41]/40 bg-[#071309]/95 p-4 sm:p-5">
          <div className="text-xs font-mono text-[#00FF41]">
            CONNECTED VIA {connectedDevice.transport.toUpperCase()}
          </div>
          <div className="mt-1 text-base sm:text-lg font-semibold text-emerald-50">
            {connectedDevice.brand} {connectedDevice.model}
          </div>
          <div className="mt-1 text-xs font-mono tabular-nums text-emerald-300/80">
            Android {connectedDevice.androidVersion} (API {connectedDevice.sdkLevel}) · {connectedDevice.abi} · {connectedDevice.resolution}
          </div>
        </div>
      )}

      <div className={`grid gap-4 ${isCompact ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-2'}`}>
        {/* USB */}
        <section className="rounded-xl border border-emerald-500/25 bg-[#071309]/95 p-5 flex flex-col justify-between gap-4">
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Usb className="h-5 w-5 text-[#00FF41]" />
                <h2 className="text-base font-semibold text-emerald-50">USB Cable</h2>
              </div>
              <span className="text-[11px] font-mono text-emerald-400">
                {webUsbAvailable ? 'WebUSB Ready' : 'Use Chrome/Edge'}
              </span>
            </div>
            <p className="mt-2 text-xs sm:text-sm text-emerald-300/80">
              Plug into your car&apos;s OTG USB port, enable USB Debugging on the panel, and tap &quot;Allow&quot; when it asks nicely.
            </p>
          </div>

          <button
            type="button"
            onClick={handleUsbConnect}
            disabled={!webUsbAvailable || busyMode !== null}
            className="matrix-btn-primary min-h-[44px] w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#00FF41] px-4 py-2 text-sm font-semibold text-[#030804] disabled:opacity-50"
          >
            <Usb className="h-4 w-4" />
            {busyMode === 'usb' ? 'Handshaking...' : 'Connect USB'}
          </button>
        </section>

        {/* Wireless */}
        <section className="rounded-xl border border-emerald-500/25 bg-[#071309]/95 p-5 flex flex-col justify-between gap-4">
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Wifi className="h-5 w-5 text-[#00FF41]" />
                <h2 className="text-base font-semibold text-emerald-50">Wireless Wi-Fi</h2>
              </div>
              <button
                type="button"
                onClick={() => setShowPairing((v) => !v)}
                className="min-h-[36px] inline-flex items-center gap-1 text-xs font-mono text-[#00FF41] hover:underline"
              >
                <KeyRound className="h-3.5 w-3.5" />
                {showPairing ? 'Hide Pair Code' : 'Android 11+ Pair'}
              </button>
            </div>
            <p className="mt-2 text-xs sm:text-sm text-emerald-300/80">
              Share a hotspot with your car panel and connect on port <span className="font-mono text-[#00FF41]">5555</span> without touching a single wire.
            </p>

            {showPairing && (
              <form onSubmit={handleWirelessPair} className="mt-3 space-y-2 rounded-lg border border-emerald-500/25 bg-[#030804] p-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={pairTarget}
                    onChange={(e) => setPairTarget(e.target.value)}
                    placeholder="IP:PairPort"
                    aria-label="Pairing IP and port"
                    className="min-h-[44px] rounded-lg border border-emerald-500/30 bg-[#071309] px-3 py-2 text-xs font-mono text-emerald-50"
                  />
                  <input
                    type="text"
                    value={pairCode}
                    onChange={(e) => setPairCode(e.target.value)}
                    placeholder="6-digit code"
                    aria-label="6-digit pairing code"
                    className="min-h-[44px] rounded-lg border border-emerald-500/30 bg-[#071309] px-3 py-2 text-xs font-mono text-emerald-50"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busyMode !== null}
                  className="matrix-btn min-h-[40px] rounded-lg border border-emerald-500/40 px-3 py-1.5 text-xs font-medium text-[#00FF41] hover:bg-emerald-950/60"
                >
                  {busyMode === 'pair' ? 'Pairing...' : 'Pair Car Panel'}
                </button>
              </form>
            )}
          </div>

          <form onSubmit={handleWirelessConnect} className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={wirelessTarget}
              onChange={(e) => setWirelessTarget(e.target.value)}
              placeholder="192.168.43.1:5555"
              aria-label="Head Unit IP and port"
              className="min-h-[44px] flex-1 rounded-lg border border-emerald-500/35 bg-[#030804] px-3 py-2 text-sm font-mono text-emerald-50 focus:outline-none focus:border-[#00FF41]"
            />
            <button
              type="submit"
              disabled={busyMode !== null}
              className="matrix-btn-primary min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg bg-[#00FF41] px-4 py-2 text-sm font-semibold text-[#030804] disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Wifi className="h-4 w-4" />
              {busyMode === 'wireless' ? 'Dialing...' : 'Connect Wi-Fi'}
            </button>
          </form>
        </section>
      </div>

      {/* Simple Couch Test Bench */}
      <section className="rounded-xl border border-emerald-500/25 bg-[#071309]/95 p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <MonitorSmartphone className="h-4 w-4 text-[#00FF41]" />
              <h2 className="text-sm font-semibold text-emerald-50">
                Couch Mode (No Car Nearby?)
              </h2>
            </div>
            <p className="mt-1 text-xs text-emerald-300/80">
              Spawn a simulated car dashboard right now to test analytics, APK conversion, and sideloading.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <select
              value={selectedVirtualId}
              onChange={(e) => setSelectedVirtualId(e.target.value)}
              aria-label="Select virtual car head unit"
              className="min-h-[44px] rounded-lg border border-emerald-500/35 bg-[#030804] px-3 py-2 text-xs text-emerald-100"
            >
              {VIRTUAL_HEAD_UNIT_PRESETS.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={handleVirtualConnect}
              disabled={busyMode !== null}
              className="matrix-btn min-h-[44px] inline-flex items-center justify-center rounded-lg border border-[#00FF41]/50 bg-[#030804] px-4 py-2 text-xs font-semibold text-[#00FF41] whitespace-nowrap shrink-0"
            >
              {busyMode === 'virtual' ? 'Spawning...' : 'Load Demo Car'}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
};
