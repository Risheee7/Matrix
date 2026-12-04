import React, { useRef, useState } from 'react';
import {
  Upload,
  Download,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  PackageCheck,
  Send,
  FileCode2,
} from 'lucide-react';
import type {
  ApkInspectionResult,
  CarDeviceInfo,
  ConversionOptions,
  ConvertedCarPackage,
  InstallFlags,
} from '../types/carPanel';
import { inspectCarPackageFile } from '../lib/apkParser';
import { convertApkForCarPanel, createSampleCarApkFile } from '../lib/apkConverter';

interface ApkConverterViewProps {
  connectedDevice: CarDeviceInfo | null;
  isCompact: boolean;
  defaultCarFlags?: boolean;
  defaultInstallFlags?: InstallFlags;
  onApkConverted?: () => void;
  onInstallPayloads: (
    fileName: string,
    packageName: string,
    payloads: Array<{ name: string; bytes: Uint8Array }>,
    flags: InstallFlags,
  ) => Promise<{ success: boolean; output: string }>;
  onGoConnect: () => void;
}

const EXTENSION_PRESETS: Array<{
  ext: ConversionOptions['targetExtension'];
  label: string;
  desc: string;
}> = [
  { ext: '.apk.1', label: '.apk.1', desc: 'BYD / Changan / Geely bypass' },
  { ext: '.bin', label: '.bin', desc: 'Factory USB installer' },
  { ext: '.apk', label: '.apk', desc: 'Car-patched single APK' },
  { ext: '.carapk', label: '.carapk', desc: 'CarPanel wrapper' },
  { ext: '.mp4', label: '.mp4', desc: 'Media-masked trick' },
  { ext: '.xapk', label: '.xapk', desc: 'Split bundle archive' },
  { ext: 'custom', label: 'Custom', desc: 'Any extension (.kpg, .bak)' },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const ApkConverterView: React.FC<ApkConverterViewProps> = ({
  connectedDevice,
  isCompact,
  defaultCarFlags = true,
  defaultInstallFlags,
  onApkConverted,
  onInstallPayloads,
  onGoConnect,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [sourceFile, setSourceFile] = useState<File | null>(null);
  const [inspection, setInspection] = useState<ApkInspectionResult | null>(null);
  const [converted, setConverted] = useState<ConvertedCarPackage | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isConverting, setIsConverting] = useState(false);
  const [isInstalling, setIsInstalling] = useState(false);
  const [installResult, setInstallResult] = useState<{ success: boolean; output: string } | null>(null);

  const [options, setOptions] = useState<ConversionOptions>({
    targetExtension: '.apk.1',
    customExtension: '.kpg',
    injectCarLauncherFlags: defaultCarFlags,
    extractBestAbiSplit: true,
    targetAbi: connectedDevice?.abi || 'arm64-v8a',
    reSignPackage: true,
    oemPreset: 'byd_dilink',
  });

  const [installFlags] = useState<InstallFlags>(
    defaultInstallFlags || {
      replace: true,
      downgrade: true,
      grantPermissions: true,
    },
  );

  const handleFileSelected = async (file: File) => {
    setParseError(null);
    setConverted(null);
    setInstallResult(null);
    setSourceFile(file);
    try {
      const result = await inspectCarPackageFile(file, connectedDevice);
      setInspection(result);
      if (connectedDevice?.abi) {
        setOptions((prev) => ({ ...prev, targetAbi: connectedDevice.abi }));
      }
    } catch (err) {
      setInspection(null);
      setParseError(err instanceof Error ? err.message : 'Failed to crack open this file.');
    }
  };

  const handleLoadSample = async () => {
    const sample = await createSampleCarApkFile();
    await handleFileSelected(sample);
  };

  const handleConvert = async () => {
    if (!sourceFile || !inspection) return;
    setIsConverting(true);
    setInstallResult(null);
    try {
      const out = await convertApkForCarPanel(sourceFile, inspection, options);
      setConverted(out);
      onApkConverted?.();
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Conversion tripped over a wire.');
    } finally {
      setIsConverting(false);
    }
  };

  const handleDownloadConverted = () => {
    if (!converted) return;
    const url = URL.createObjectURL(converted.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = converted.outputFileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleInstallToCar = async () => {
    if (!converted || !inspection) return;
    setIsInstalling(true);
    setInstallResult(null);
    try {
      const res = await onInstallPayloads(
        converted.outputFileName,
        inspection.packageName,
        converted.installPayloads,
        installFlags,
      );
      setInstallResult(res);
    } finally {
      setIsInstalling(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#00FF41]">
            APK-to-Car Morph Machine
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-emerald-300/80 max-w-xl">
            Drop any <span className="font-mono">.apk / .xapk / .apkm</span> file. We disguise its extension so stubborn car panels let it inside, then beam it straight to your dashboard.
          </p>
        </div>
        <button
          type="button"
          onClick={handleLoadSample}
          className="matrix-btn min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg border border-emerald-500/40 bg-[#071309] px-3.5 py-2 text-xs font-medium text-[#00FF41] hover:border-[#00FF41] whitespace-nowrap shrink-0"
        >
          <FileCode2 className="h-4 w-4" />
          Try Sample APK
        </button>
      </div>

      {/* Simple Dropzone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          const f = e.dataTransfer.files?.[0];
          if (f) void handleFileSelected(f);
        }}
        className={`rounded-xl border-2 border-dashed p-6 sm:p-8 text-center transition-colors ${
          isDragging
            ? 'border-[#00FF41] bg-emerald-950/30'
            : 'border-emerald-500/35 bg-[#071309]/95'
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept=".apk,.xapk,.apkm,.apks,.zip,.bin,.carapk,.1"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void handleFileSelected(f);
          }}
        />
        <Upload className="mx-auto h-7 w-7 text-[#00FF41]" />
        <h2 className="mt-2.5 text-sm sm:text-base font-semibold text-emerald-50 truncate">
          {sourceFile ? sourceFile.name : 'Drop any APK, XAPK, APKM, or APKS here'}
        </h2>
        <p className="mt-1 text-xs text-emerald-300/75">
          Cracked open locally in your browser · Zero uploads to sketchy servers
        </p>
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="matrix-btn-primary mt-4 min-h-[44px] inline-flex items-center gap-2 rounded-lg bg-[#00FF41] px-5 py-2 text-sm font-semibold text-[#030804]"
        >
          Pick APK File
        </button>
      </div>

      {parseError && (
        <div className="flex items-start gap-2.5 rounded-lg border border-red-500/40 bg-red-950/30 p-3.5 text-xs sm:text-sm text-red-300">
          <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
          <span>{parseError}</span>
        </div>
      )}

      {inspection && (
        <div className={`grid gap-4 ${isCompact ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-12'}`}>
          {/* Left: Quick Inspection */}
          <div className={`${isCompact ? '' : 'lg:col-span-5'} rounded-xl border border-emerald-500/25 bg-[#071309]/95 p-5 space-y-4`}>
            <div>
              <div className="text-[11px] font-mono text-[#00FF41]">
                PARSED {inspection.containerType.toUpperCase()}
              </div>
              <h3 className="mt-0.5 text-base font-semibold text-emerald-50">
                {inspection.appLabel}
              </h3>
              <p className="text-xs font-mono text-emerald-300/75 break-all">
                {inspection.packageName}
              </p>
            </div>

            <dl className="divide-y divide-emerald-500/15 text-xs font-mono">
              <div className="py-2 flex justify-between gap-2">
                <dt className="text-emerald-400/80">Version</dt>
                <dd className="tabular-nums text-emerald-100">{inspection.versionName}</dd>
              </div>
              <div className="py-2 flex justify-between gap-2">
                <dt className="text-emerald-400/80">Size</dt>
                <dd className="tabular-nums text-emerald-100">{formatBytes(inspection.fileSize)}</dd>
              </div>
              <div className="py-2 flex justify-between gap-2">
                <dt className="text-emerald-400/80">Android API</dt>
                <dd className="tabular-nums text-emerald-100">
                  {inspection.minSdk} → {inspection.targetSdk}
                </dd>
              </div>
              <div className="py-2 flex justify-between gap-2">
                <dt className="text-emerald-400/80">ABIs</dt>
                <dd className="text-right text-emerald-100">{inspection.abis.join(', ')}</dd>
              </div>
            </dl>

            <div className="border-t border-emerald-500/20 pt-3 space-y-2">
              {inspection.compatibilityNotes.map((note, idx) => (
                <div key={idx} className="flex items-start gap-2 text-xs text-emerald-200/90">
                  {note.level === 'ok' ? (
                    <CheckCircle2 className="h-4 w-4 text-[#00FF41] shrink-0 mt-0.5" />
                  ) : note.level === 'warn' ? (
                    <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle className="h-4 w-4 text-red-400 shrink-0 mt-0.5" />
                  )}
                  <span>{note.message}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Right: Simple Disguise & Convert */}
          <div className={`${isCompact ? '' : 'lg:col-span-7'} rounded-xl border border-emerald-500/25 bg-[#071309]/95 p-5 space-y-4`}>
            <h3 className="text-base font-semibold text-[#00FF41]">
              Pick Your Car Disguise Extension
            </h3>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {EXTENSION_PRESETS.map((item) => {
                const active = options.targetExtension === item.ext;
                return (
                  <button
                    key={item.ext}
                    type="button"
                    onClick={() => setOptions((prev) => ({ ...prev, targetExtension: item.ext }))}
                    className={`min-h-[54px] rounded-lg border px-3 py-2 text-left transition-colors ${
                      active
                        ? 'border-[#00FF41] bg-emerald-950/60 text-[#00FF41]'
                        : 'border-emerald-500/25 bg-[#030804] text-emerald-200 hover:border-emerald-500/50'
                    }`}
                  >
                    <div className="font-mono text-sm font-semibold">{item.label}</div>
                    <div className="text-[11px] text-emerald-300/70 truncate">{item.desc}</div>
                  </button>
                );
              })}
            </div>

            {options.targetExtension === 'custom' && (
              <input
                type="text"
                value={options.customExtension}
                onChange={(e) => setOptions((prev) => ({ ...prev, customExtension: e.target.value }))}
                placeholder=".kpg"
                aria-label="Custom extension"
                className="min-h-[44px] w-48 rounded-lg border border-emerald-500/35 bg-[#030804] px-3 py-2 text-sm font-mono text-emerald-50"
              />
            )}

            <div className="space-y-2.5 pt-2 border-t border-emerald-500/20 text-xs text-emerald-200">
              <label className="flex items-start gap-2.5 cursor-pointer min-h-[36px]">
                <input
                  type="checkbox"
                  checked={options.injectCarLauncherFlags}
                  onChange={(e) =>
                    setOptions((prev) => ({ ...prev, injectCarLauncherFlags: e.target.checked }))
                  }
                  className="mt-0.5 h-4 w-4 accent-[#00FF41]"
                />
                <span>Inject Car Launcher &amp; Android Auto metadata (turns phone apps into car-friendly apps)</span>
              </label>
              <label className="flex items-start gap-2.5 cursor-pointer min-h-[36px]">
                <input
                  type="checkbox"
                  checked={options.reSignPackage}
                  onChange={(e) =>
                    setOptions((prev) => ({ ...prev, reSignPackage: e.target.checked }))
                  }
                  className="mt-0.5 h-4 w-4 accent-[#00FF41]"
                />
                <span>Auto-sign modified APK with RSA-2048 cert so the car won&apos;t reject it</span>
              </label>
            </div>

            <button
              type="button"
              onClick={handleConvert}
              disabled={isConverting}
              className="matrix-btn-primary min-h-[44px] w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-lg bg-[#00FF41] px-5 py-2 text-sm font-semibold text-[#030804] disabled:opacity-50"
            >
              <PackageCheck className="h-4 w-4" />
              {isConverting ? 'Morphing APK...' : 'Convert for Car Panel'}
            </button>

            {converted && (
              <div className="border-t border-emerald-500/25 pt-4 space-y-3">
                <div>
                  <div className="text-xs font-mono text-[#00FF41]">READY TO DEPLOY</div>
                  <div className="font-mono text-sm font-semibold text-emerald-50 break-all">
                    {converted.outputFileName}
                  </div>
                  <div className="text-xs font-mono text-emerald-300/75 tabular-nums">
                    {formatBytes(converted.outputSize)} · {converted.signedWithCert}
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row gap-2.5">
                  <button
                    type="button"
                    onClick={handleDownloadConverted}
                    className="matrix-btn min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg border border-emerald-500/40 bg-[#030804] px-4 py-2 text-xs font-semibold text-emerald-100"
                  >
                    <Download className="h-4 w-4" />
                    Download {converted.outputExtension}
                  </button>

                  {connectedDevice ? (
                    <button
                      type="button"
                      onClick={handleInstallToCar}
                      disabled={isInstalling}
                      className="matrix-btn-primary min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg bg-[#00FF41] px-4 py-2 text-sm font-semibold text-[#030804] disabled:opacity-50"
                    >
                      <Send className="h-4 w-4" />
                      {isInstalling ? 'Installing...' : `Install on ${connectedDevice.model}`}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={onGoConnect}
                      className="matrix-btn min-h-[44px] inline-flex items-center justify-center rounded-lg border border-[#00FF41]/50 px-4 py-2 text-xs font-semibold text-[#00FF41]"
                    >
                      Connect Car to Install
                    </button>
                  )}
                </div>

                {installResult && (
                  <div
                    className={`rounded-lg border p-3 text-xs font-mono ${
                      installResult.success
                        ? 'border-[#00FF41]/50 bg-emerald-950/40 text-[#00FF41]'
                        : 'border-red-500/40 bg-red-950/30 text-red-300'
                    }`}
                  >
                    {installResult.output}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
