export type TransportMode = 'usb' | 'wireless' | 'virtual';

export interface CarDeviceInfo {
  id: string;
  transport: TransportMode;
  model: string;
  manufacturer: string;
  brand: string;
  androidVersion: string;
  sdkLevel: number;
  abi: string;
  supportedAbis: string[];
  resolution: string;
  densityDpi: number;
  socHardware: string;
  kernelVersion: string;
  buildId: string;
  serial: string;
  ipAddress?: string;
}

export interface TelemetrySnapshot {
  timestamp: number;
  cpuTotalPct: number;
  cpuCorePcts: number[];
  ramUsedMb: number;
  ramTotalMb: number;
  ramCachedMb: number;
  storageUsedGb: number;
  storageTotalGb: number;
  cpuTempC: number;
  batteryOrAccVoltageV: number;
  powerSource: string;
  uptimeSeconds: number;
  wifiSsid: string;
  wifiRssiDbm: number;
  bluetoothEnabled: boolean;
  topProcesses: Array<{
    pid: number;
    name: string;
    cpuPct: number;
    memMb: number;
  }>;
}

export interface InstalledApp {
  packageName: string;
  apkPath: string;
  isSystem: boolean;
  versionName: string;
  isAutomotiveCapable: boolean;
}

export interface ApkInspectionResult {
  fileName: string;
  fileSize: number;
  containerType: 'apk' | 'xapk' | 'apkm' | 'apks' | 'zip' | 'custom';
  packageName: string;
  appLabel: string;
  versionName: string;
  versionCode: number;
  minSdk: number;
  targetSdk: number;
  abis: string[];
  permissions: string[];
  hasAutomotiveMetadata: boolean;
  hasCarLauncherCategory: boolean;
  isSigned: boolean;
  splitApkNames: string[];
  rawEntriesCount: number;
  compatibilityNotes: Array<{
    level: 'ok' | 'warn' | 'error';
    message: string;
  }>;
}

export type TargetCarExtension =
  | '.apk'
  | '.apk.1'
  | '.bin'
  | '.carapk'
  | '.xapk'
  | '.mp4'
  | 'custom';

export interface ConversionOptions {
  targetExtension: TargetCarExtension;
  customExtension: string;
  injectCarLauncherFlags: boolean;
  extractBestAbiSplit: boolean;
  targetAbi: string;
  reSignPackage: boolean;
  oemPreset: 'generic' | 'byd_dilink' | 'changan_geely' | 'aftermarket_aaos';
}

export interface ConvertedCarPackage {
  outputFileName: string;
  outputSize: number;
  outputExtension: string;
  blob: Blob;
  installPayloads: Array<{ name: string; bytes: Uint8Array }>;
  appliedSteps: string[];
  signedWithCert: string;
}

export interface InstallFlags {
  replace: boolean;
  downgrade: boolean;
  grantPermissions: boolean;
}

export interface DeploymentLogEntry {
  id: string;
  timestamp: number;
  fileName: string;
  packageName: string;
  transport: TransportMode;
  status: 'queued' | 'transferring' | 'installing' | 'success' | 'failed';
  progressPct: number;
  detail: string;
}

export interface OperatorProfile {
  id: string;
  displayName: string;
  username: string;
  provider: 'matrix' | 'google' | 'phone';
  description: string;
  carRig?: string;
  qrToken: string;
  stats: {
    appsInstalled: number;
    apksConverted: number;
    geminiQueries: number;
    carSessions: number;
    installedPackages: string[];
  };
  friends: string[];
  createdAt: string;
}

export interface PublicOperatorProfile {
  id: string;
  displayName: string;
  username: string;
  provider: 'matrix' | 'google' | 'phone';
  description: string;
  carRig?: string;
  qrToken: string;
  stats: {
    appsInstalled: number;
    apksConverted: number;
    geminiQueries: number;
    carSessions: number;
  };
  createdAt: string;
}

export interface CyberSettings {
  matrixRainEnabled: boolean;
  hyperGlow: boolean;
  telemetryPollMs: 1500 | 2500 | 5000;
  defaultInstallFlags: InstallFlags;
  autoCarFlagsOnConvert: boolean;
  matrixPulseFeedback: boolean;
  soundFxEnabled: boolean;
}

