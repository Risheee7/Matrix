import React, { useRef, useState } from 'react';
import {
  Upload,
  Play,
  Square,
  Trash2,
  Search,
  Terminal,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import JSZip from 'jszip';
import type {
  CarDeviceInfo,
  DeploymentLogEntry,
  InstalledApp,
  InstallFlags,
} from '../types/carPanel';
import { inspectCarPackageFile } from '../lib/apkParser';

interface AppManagerViewProps {
  device: CarDeviceInfo | null;
  isCompact: boolean;
  installedApps: InstalledApp[];
  deploymentLogs: DeploymentLogEntry[];
  onRefreshApps: (includeSystem: boolean) => Promise<void>;
  onLaunchApp: (pkg: string) => Promise<void>;
  onForceStopApp: (pkg: string) => Promise<void>;
  onUninstallApp: (pkg: string) => Promise<void>;
  onRunShell: (cmd: string) => Promise<string>;
  defaultInstallFlags?: InstallFlags;
  onInstallPayloads: (
    fileName: string,
    packageName: string,
    payloads: Array<{ name: string; bytes: Uint8Array }>,
    flags: InstallFlags,
  ) => Promise<{ success: boolean; output: string }>;
  onGoConnect: () => void;
}

export const AppManagerView: React.FC<AppManagerViewProps> = ({
  device,
  isCompact,
  installedApps,
  deploymentLogs,
  onRefreshApps,
  onLaunchApp,
  onForceStopApp,
  onUninstallApp,
  onRunShell,
  defaultInstallFlags,
  onInstallPayloads,
  onGoConnect,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [includeSystem, setIncludeSystem] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isInstallingDirect, setIsInstallingDirect] = useState(false);
  const [shellInput, setShellInput] = useState('pm list features | grep automotive');
  const [shellOutput, setShellOutput] = useState('');
  const [isRunningShell, setIsRunningShell] = useState(false);

  if (!device) {
    return (
      <div className="rounded-xl border border-emerald-500/25 bg-[#071309]/95 p-8 text-center">
        <h2 className="text-lg font-semibold text-[#00FF41]">
          Car App Vault Locked
        </h2>
        <p className="mt-2 text-xs sm:text-sm text-emerald-300/80 max-w-md mx-auto">
          Connect your car panel via USB or Wi-Fi first so we can beam apps onto your dashboard and kick out factory bloatware.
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

  const handleDirectUpload = async (file: File) => {
    setIsInstallingDirect(true);
    try {
      const inspection = await inspectCarPackageFile(file, device);
      const buf = new Uint8Array(await file.arrayBuffer());
      let payloads: Array<{ name: string; bytes: Uint8Array }> = [
        { name: file.name.replace(/\.(apk\.1|bin|carapk|mp4)$/i, '.apk'), bytes: buf },
      ];

      if (inspection.splitApkNames.length > 1) {
        const zip = await JSZip.loadAsync(buf);
        const targetAbiToken = device.abi.replace(/-/g, '_');
        const selected: Array<{ name: string; bytes: Uint8Array }> = [];
        for (const sName of inspection.splitApkNames) {
          const isBase = /base\.apk$/i.test(sName);
          const isOtherAbi =
            /(arm64|armeabi|x86)/i.test(sName) &&
            !sName.includes(targetAbiToken) &&
            !sName.includes(device.abi);
          if (isBase || !isOtherAbi) {
            selected.push({ name: sName, bytes: await zip.file(sName)!.async('uint8array') });
          }
        }
        if (selected.length > 0) payloads = selected;
      }

      await onInstallPayloads(
        file.name,
        inspection.packageName,
        payloads,
        defaultInstallFlags || {
          replace: true,
          downgrade: true,
          grantPermissions: true,
        },
      );
      await onRefreshApps(includeSystem);
    } finally {
      setIsInstallingDirect(false);
    }
  };

  const handleManualRefresh = async () => {
    setIsRefreshing(true);
    try {
      await onRefreshApps(includeSystem);
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleRunShellSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shellInput.trim()) return;
    setIsRunningShell(true);
    try {
      const out = await onRunShell(shellInput);
      setShellOutput(out || '(Done, zero complaints from stdout)');
    } catch (err) {
      setShellOutput(err instanceof Error ? err.message : 'Shell command failed');
    } finally {
      setIsRunningShell(false);
    }
  };

  const filteredApps = installedApps.filter((app) =>
    app.packageName.toLowerCase().includes(searchQuery.trim().toLowerCase()),
  );

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#00FF41]">
          Car App Installer &amp; Control
        </h1>
        <p className="mt-1 text-xs sm:text-sm text-emerald-300/80">
          Beam any APK or converted file straight onto {device.model} via {device.transport.toUpperCase()} ADB.
        </p>
      </div>

      {/* Direct Upload + Logs */}
      <div className={`grid gap-4 ${isCompact ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-2'}`}>
        <div className="rounded-xl border border-emerald-500/25 bg-[#071309]/95 p-5">
          <input
            ref={fileInputRef}
            type="file"
            accept=".apk,.xapk,.apkm,.apks,.bin,.carapk,.mp4,.1"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleDirectUpload(f);
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={isInstallingDirect}
            className="matrix-btn min-h-[120px] w-full rounded-xl border-2 border-dashed border-emerald-500/35 p-5 text-center disabled:opacity-50"
          >
            <Upload className="mx-auto h-6 w-6 text-[#00FF41]" />
            <div className="mt-2 text-sm font-semibold text-emerald-50">
              {isInstallingDirect ? 'Beaming to Car Panel...' : 'Tap to Sideload APK / .apk.1 / .bin'}
            </div>
            <div className="mt-1 text-xs text-emerald-300/70">
              Auto-unwraps split bundles &amp; grants permissions
            </div>
          </button>
        </div>

        <div className="rounded-xl border border-emerald-500/25 bg-[#071309]/95 p-5">
          <h2 className="text-sm font-semibold text-[#00FF41] mb-3">Install Log</h2>
          {deploymentLogs.length === 0 ? (
            <p className="py-6 text-center text-xs text-emerald-300/70">
              Nothing installed yet. Feed the car an APK!
            </p>
          ) : (
            <div className="divide-y divide-emerald-500/15 max-h-40 overflow-y-auto">
              {deploymentLogs.map((log) => (
                <div key={log.id} className="py-2 flex items-center justify-between gap-2 text-xs font-mono">
                  <div className="flex items-center gap-2 min-w-0">
                    {log.status === 'success' ? (
                      <CheckCircle2 className="h-4 w-4 text-[#00FF41] shrink-0" />
                    ) : log.status === 'failed' ? (
                      <AlertCircle className="h-4 w-4 text-red-400 shrink-0" />
                    ) : (
                      <RefreshCw className="h-4 w-4 text-[#00FF41] animate-spin shrink-0" />
                    )}
                    <span className="truncate text-emerald-100">{log.fileName}</span>
                  </div>
                  <span className="tabular-nums text-[#00FF41] shrink-0">{log.progressPct}%</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Installed Apps List (Cropped cleanly for mobile & PC) */}
      <div className="rounded-xl border border-emerald-500/25 bg-[#071309]/95 p-4 sm:p-5 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="text-sm font-semibold text-[#00FF41]">
            Installed Apps ({filteredApps.length})
          </h2>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 sm:flex-initial">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-emerald-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search app..."
                aria-label="Search installed apps"
                className="min-h-[44px] w-full sm:w-48 rounded-lg border border-emerald-500/35 bg-[#030804] pl-8 pr-3 py-1.5 text-xs text-emerald-50"
              />
            </div>

            <button
              type="button"
              onClick={() => {
                const next = !includeSystem;
                setIncludeSystem(next);
                void onRefreshApps(next);
              }}
              className="matrix-btn min-h-[44px] rounded-lg border border-emerald-500/35 bg-[#030804] px-3 py-1.5 text-xs text-emerald-200"
            >
              {includeSystem ? 'User + System' : 'User Apps'}
            </button>

            <button
              type="button"
              onClick={handleManualRefresh}
              disabled={isRefreshing}
              className="matrix-btn min-h-[44px] inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/35 bg-[#030804] px-3 py-1.5 text-xs text-[#00FF41]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        <div className="divide-y divide-emerald-500/15">
          {filteredApps.length === 0 ? (
            <div className="py-8 text-center text-xs text-emerald-300/70">
              No matching apps found on {device.model}.
            </div>
          ) : (
            filteredApps.map((app) => (
              <div
                key={app.packageName}
                className="py-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="font-mono text-xs sm:text-sm text-emerald-50 truncate">
                    {app.packageName}
                  </div>
                  <div className="text-[11px] font-mono text-emerald-400/75 truncate">
                    {app.isSystem ? 'System' : 'User'}
                    {!isCompact ? ` · ${app.apkPath}` : ''}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void onLaunchApp(app.packageName)}
                    className="matrix-btn min-h-[40px] inline-flex items-center gap-1 rounded-lg border border-emerald-500/35 bg-[#030804] px-3 py-1.5 text-xs text-[#00FF41]"
                  >
                    <Play className="h-3 w-3" />
                    Launch
                  </button>
                  <button
                    type="button"
                    onClick={() => void onForceStopApp(app.packageName)}
                    className="matrix-btn min-h-[40px] inline-flex items-center gap-1 rounded-lg border border-emerald-500/35 bg-[#030804] px-3 py-1.5 text-xs text-emerald-200"
                  >
                    <Square className="h-3 w-3" />
                    Stop
                  </button>
                  {!app.isSystem && (
                    <button
                      type="button"
                      onClick={() => void onUninstallApp(app.packageName)}
                      className="matrix-btn-danger min-h-[40px] inline-flex items-center gap-1 rounded-lg border border-red-500/35 bg-[#030804] px-3 py-1.5 text-xs text-red-400"
                    >
                      <Trash2 className="h-3 w-3" />
                      Remove
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Simple ADB Terminal + Quick Car Toolbox */}
      <div className="rounded-xl border border-emerald-500/25 bg-[#071309]/95 p-4 sm:p-5 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-[#00FF41]">
          <Terminal className="h-4 w-4" />
          <span>Matrix ADB Shell &amp; Car Toolbox</span>
        </div>

        <div className="flex flex-wrap gap-2">
          {[
            { label: 'Force Landscape', cmd: 'settings put system user_rotation 1' },
            { label: 'Car Storage (df)', cmd: 'df -h /data' },
            { label: 'Boost DPI (180)', cmd: 'wm density 180' },
            { label: 'Reset DPI', cmd: 'wm density reset' },
            { label: 'Battery & ACC', cmd: 'dumpsys battery' },
          ].map((preset) => (
            <button
              key={preset.label}
              type="button"
              disabled={isRunningShell}
              onClick={async () => {
                setShellInput(preset.cmd);
                setIsRunningShell(true);
                try {
                  const out = await onRunShell(preset.cmd);
                  setShellOutput(out || '(Done, zero complaints from stdout)');
                } catch (err) {
                  setShellOutput(err instanceof Error ? err.message : 'Shell command failed');
                } finally {
                  setIsRunningShell(false);
                }
              }}
              className="matrix-btn min-h-[36px] rounded-lg border border-emerald-500/35 bg-[#030804] px-3 py-1 text-xs font-mono text-[#00FF41] disabled:opacity-50"
            >
              {preset.label}
            </button>
          ))}
        </div>

        <form onSubmit={handleRunShellSubmit} className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={shellInput}
            onChange={(e) => setShellInput(e.target.value)}
            placeholder="wm size, getprop, dumpsys..."
            aria-label="ADB shell command"
            className="min-h-[44px] flex-1 rounded-lg border border-emerald-500/35 bg-[#030804] px-3 py-2 text-xs font-mono text-emerald-50"
          />
          <button
            type="submit"
            disabled={isRunningShell}
            className="matrix-btn-primary min-h-[44px] rounded-lg bg-[#00FF41] px-4 py-2 text-xs font-semibold text-[#030804] whitespace-nowrap shrink-0"
          >
            {isRunningShell ? 'Executing...' : 'Run'}
          </button>
        </form>

        {shellOutput && (
          <pre className="rounded-lg border border-emerald-500/20 bg-[#030804] p-3 text-xs font-mono text-emerald-200 overflow-x-auto max-h-44">
            {shellOutput}
          </pre>
        )}
      </div>
    </div>
  );
};
