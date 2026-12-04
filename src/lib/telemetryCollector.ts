import type {
  CarDeviceInfo,
  InstalledApp,
  InstallFlags,
  TelemetrySnapshot,
  TransportMode,
} from '../types/carPanel';
import { WebUsbAdbClient } from './webUsbAdb';

export interface CarPanelDriver {
  transport: TransportMode;
  getDeviceInfo(): Promise<CarDeviceInfo>;
  getTelemetry(): Promise<TelemetrySnapshot>;
  listInstalledApps(includeSystem?: boolean): Promise<InstalledApp[]>;
  launchApp(packageName: string): Promise<string>;
  forceStopApp(packageName: string): Promise<string>;
  uninstallApp(packageName: string): Promise<string>;
  runShell(command: string): Promise<string>;
  installPayloads(
    files: Array<{ name: string; bytes: Uint8Array }>,
    flags: InstallFlags,
    onProgress?: (stage: 'transferring' | 'installing', pct: number) => void,
  ): Promise<{ success: boolean; output: string }>;
  disconnect(): Promise<void>;
}

const TELEMETRY_SHELL_SCRIPT = [
  'echo "===MEM===" && head -n 6 /proc/meminfo',
  'echo "===CPU===" && head -n 9 /proc/stat',
  'echo "===DF===" && df -k /data | tail -n 1',
  'echo "===TEMP===" && cat /sys/class/thermal/thermal_zone0/temp 2>/dev/null || echo 42000',
  'echo "===UPTIME===" && cat /proc/uptime',
  'echo "===BATT===" && dumpsys battery 2>/dev/null | head -n 16',
  'echo "===WIFI===" && dumpsys wifi 2>/dev/null | grep -E "SSID:|mWifiInfo" | head -n 2',
  'echo "===BT===" && settings get global bluetooth_on 2>/dev/null',
  'echo "===TOP===" && top -b -n 1 -m 5 2>/dev/null | tail -n 6',
].join(' && ');

const PROPS_SHELL_SCRIPT = [
  'echo "MODEL=$(getprop ro.product.model)"',
  'echo "MFR=$(getprop ro.product.manufacturer)"',
  'echo "BRAND=$(getprop ro.product.brand)"',
  'echo "REL=$(getprop ro.build.version.release)"',
  'echo "SDK=$(getprop ro.build.version.sdk)"',
  'echo "ABI=$(getprop ro.product.cpu.abi)"',
  'echo "ABIS=$(getprop ro.product.cpu.abilist)"',
  'echo "HW=$(getprop ro.hardware)"',
  'echo "BUILD=$(getprop ro.build.display.id)"',
  'echo "SERIAL=$(getprop ro.serialno)"',
  'echo "WMSIZE=$(wm size 2>/dev/null | tail -n 1)"',
  'echo "WMDENS=$(wm density 2>/dev/null | tail -n 1)"',
  'echo "UNAME=$(uname -r)"',
].join(' && ');

function parseKeyValues(raw: string): Record<string, string> {
  const map: Record<string, string> = {};
  for (const line of raw.split('\n')) {
    const idx = line.indexOf('=');
    if (idx > 0) {
      map[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
    }
  }
  return map;
}

function parseDevicePropsOutput(raw: string, id: string, transport: TransportMode, ipAddress?: string): CarDeviceInfo {
  const kv = parseKeyValues(raw);
  const sizeMatch = (kv.WMSIZE || '').match(/(\d+x\d+)/);
  const densMatch = (kv.WMDENS || '').match(/(\d+)/);
  return {
    id,
    transport,
    model: kv.MODEL || 'Android Car Panel',
    manufacturer: kv.MFR || 'Automotive OEM',
    brand: kv.BRAND || 'Android',
    androidVersion: kv.REL || '11',
    sdkLevel: Number(kv.SDK) || 30,
    abi: kv.ABI || 'arm64-v8a',
    supportedAbis: (kv.ABIS || kv.ABI || 'arm64-v8a,armeabi-v7a')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    resolution: sizeMatch ? sizeMatch[1] : '1280x720',
    densityDpi: densMatch ? Number(densMatch[1]) : 240,
    socHardware: kv.HW || 'qcom / unisoc',
    kernelVersion: kv.UNAME || '5.4.x',
    buildId: kv.BUILD || 'AAOS-Panel',
    serial: kv.SERIAL || id,
    ipAddress,
  };
}

interface CpuSample {
  total: number;
  idle: number;
}

function parseTelemetryOutput(raw: string, prevCpuSamples: CpuSample[]): {
  snapshot: TelemetrySnapshot;
  nextCpuSamples: CpuSample[];
} {
  const sections: Record<string, string> = {};
  let currentKey = '';
  for (const line of raw.split('\n')) {
    const hdr = line.match(/^===([A-Z]+)===$/);
    if (hdr) {
      currentKey = hdr[1];
      sections[currentKey] = '';
    } else if (currentKey) {
      sections[currentKey] = (sections[currentKey] || '') + line + '\n';
    }
  }

  // Memory
  const memText = sections.MEM || '';
  const memTotalKb = Number((memText.match(/MemTotal:\s+(\d+)/) || [])[1] || 4096 * 1024);
  const memAvailKb = Number((memText.match(/MemAvailable:\s+(\d+)/) || [])[1] || memTotalKb * 0.45);
  const cachedKb = Number((memText.match(/Cached:\s+(\d+)/) || [])[1] || 512 * 1024);
  const ramTotalMb = Math.round(memTotalKb / 1024);
  const ramUsedMb = Math.max(0, Math.round((memTotalKb - memAvailKb) / 1024));
  const ramCachedMb = Math.round(cachedKb / 1024);

  // CPU
  const cpuLines = (sections.CPU || '')
    .split('\n')
    .filter((l) => /^cpu\d*\s+/.test(l));
  const nextCpuSamples: CpuSample[] = [];
  const corePcts: number[] = [];
  let cpuTotalPct = 24;

  cpuLines.forEach((line, idx) => {
    const parts = line.trim().split(/\s+/).slice(1).map(Number);
    const idle = (parts[3] || 0) + (parts[4] || 0);
    const total = parts.reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0);
    nextCpuSamples.push({ total, idle });

    const prev = prevCpuSamples[idx];
    let pct = 18;
    if (prev && total > prev.total) {
      const dTotal = total - prev.total;
      const dIdle = idle - prev.idle;
      pct = Math.max(1, Math.min(100, Math.round(((dTotal - dIdle) / dTotal) * 100)));
    }
    if (idx === 0) cpuTotalPct = pct;
    else corePcts.push(pct);
  });

  // Storage
  const dfParts = (sections.DF || '').trim().split(/\s+/);
  let storageTotalGb = 64;
  let storageUsedGb = 22.4;
  if (dfParts.length >= 4 && Number(dfParts[1]) > 0) {
    storageTotalGb = Number((Number(dfParts[1]) / (1024 * 1024)).toFixed(1));
    storageUsedGb = Number((Number(dfParts[2]) / (1024 * 1024)).toFixed(1));
  }

  // Thermal
  const rawTemp = Number((sections.TEMP || '').trim());
  const cpuTempC = rawTemp > 1000 ? Number((rawTemp / 1000).toFixed(1)) : Number((rawTemp || 44).toFixed(1));

  // Uptime
  const uptimeSeconds = Math.floor(Number(((sections.UPTIME || '').trim().split(/\s+/)[0]) || 1200));

  // Battery / Voltage
  const battText = sections.BATT || '';
  const voltageMv = Number((battText.match(/voltage:\s*(\d+)/) || [])[1] || 13800);
  const acPowered = /AC powered:\s*true/i.test(battText);
  const usbPowered = /USB powered:\s*true/i.test(battText);
  const batteryOrAccVoltageV = Number((voltageMv > 100 ? voltageMv / 1000 : 13.8).toFixed(2));
  const powerSource = acPowered ? 'ACC 12V Rail' : usbPowered ? 'USB Host Bus' : 'Vehicle DC';

  // Wi-Fi & Bluetooth
  const wifiText = sections.WIFI || '';
  const ssidMatch = wifiText.match(/SSID:\s*"?([^",\n]+)"?/);
  const rssiMatch = wifiText.match(/RSSI:\s*(-?\d+)/);
  const wifiSsid = ssidMatch ? ssidMatch[1] : 'Connected LAN';
  const wifiRssiDbm = rssiMatch ? Number(rssiMatch[1]) : -54;
  const bluetoothEnabled = (sections.BT || '').trim() === '1';

  // Top Processes
  const topProcesses: TelemetrySnapshot['topProcesses'] = [];
  for (const line of (sections.TOP || '').split('\n')) {
    const m = line.trim().match(/^(\d+)\s+\S+\s+\S+\s+\S+\s+\S+\s+\S+\s+\S+\s+[A-Z]\s+([\d.]+)\s+([\d.]+)\s+\S+\s+(.+)$/);
    if (m) {
      topProcesses.push({
        pid: Number(m[1]),
        cpuPct: Number(m[2]),
        memMb: Math.round((Number(m[3]) / 100) * ramTotalMb),
        name: m[4].trim(),
      });
    }
  }

  return {
    snapshot: {
      timestamp: Date.now(),
      cpuTotalPct,
      cpuCorePcts: corePcts.length ? corePcts : [cpuTotalPct],
      ramUsedMb,
      ramTotalMb,
      ramCachedMb,
      storageUsedGb,
      storageTotalGb,
      cpuTempC,
      batteryOrAccVoltageV,
      powerSource,
      uptimeSeconds,
      wifiSsid,
      wifiRssiDbm,
      bluetoothEnabled,
      topProcesses,
    },
    nextCpuSamples,
  };
}

function parsePackagesOutput(raw: string, isSystem: boolean): InstalledApp[] {
  const apps: InstalledApp[] = [];
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('package:')) continue;
    const body = trimmed.slice('package:'.length);
    const eqIdx = body.lastIndexOf('=');
    if (eqIdx > 0) {
      const apkPath = body.slice(0, eqIdx);
      const packageName = body.slice(eqIdx + 1);
      apps.push({
        packageName,
        apkPath,
        isSystem,
        versionName: 'Installed',
        isAutomotiveCapable: /auto|car|maps|waze|spotify|music|navi|obd|torque/i.test(packageName),
      });
    }
  }
  return apps.sort((a, b) => a.packageName.localeCompare(b.packageName));
}

function uint8ToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(bytes.length, i + chunkSize));
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(''));
}

export class WebUsbPanelDriver implements CarPanelDriver {
  public readonly transport: TransportMode = 'usb';
  private client: WebUsbAdbClient;
  private prevCpu: CpuSample[] = [];
  private deviceId: string;

  constructor(client: WebUsbAdbClient, deviceId: string) {
    this.client = client;
    this.deviceId = deviceId;
  }

  async getDeviceInfo(): Promise<CarDeviceInfo> {
    const out = await this.client.shell(PROPS_SHELL_SCRIPT);
    return parseDevicePropsOutput(out, this.deviceId, 'usb');
  }

  async getTelemetry(): Promise<TelemetrySnapshot> {
    const out = await this.client.shell(TELEMETRY_SHELL_SCRIPT);
    const parsed = parseTelemetryOutput(out, this.prevCpu);
    this.prevCpu = parsed.nextCpuSamples;
    return parsed.snapshot;
  }

  async listInstalledApps(includeSystem = false): Promise<InstalledApp[]> {
    const userOut = await this.client.shell('pm list packages -3 -f');
    const apps = parsePackagesOutput(userOut, false);
    if (includeSystem) {
      const sysOut = await this.client.shell('pm list packages -s -f');
      apps.push(...parsePackagesOutput(sysOut, true));
    }
    return apps;
  }

  async launchApp(packageName: string): Promise<string> {
    return this.client.shell(`monkey -p ${packageName} -c android.intent.category.LAUNCHER 1`);
  }

  async forceStopApp(packageName: string): Promise<string> {
    return this.client.shell(`am force-stop ${packageName}`);
  }

  async uninstallApp(packageName: string): Promise<string> {
    return this.client.shell(`pm uninstall ${packageName}`);
  }

  async runShell(command: string): Promise<string> {
    return this.client.shell(command);
  }

  async installPayloads(
    files: Array<{ name: string; bytes: Uint8Array }>,
    flags: InstallFlags,
    onProgress?: (stage: 'transferring' | 'installing', pct: number) => void,
  ): Promise<{ success: boolean; output: string }> {
    const flagStr = [
      flags.replace ? '-r' : '',
      flags.downgrade ? '-d' : '',
      flags.grantPermissions ? '-g' : '',
    ]
      .filter(Boolean)
      .join(' ');

    if (files.length === 1) {
      const remotePath = `/data/local/tmp/carpanel_${Date.now()}.apk`;
      await this.client.pushFile(remotePath, files[0].bytes, (pct) => onProgress?.('transferring', pct));
      onProgress?.('installing', 100);
      const out = await this.client.shell(`pm install ${flagStr} "${remotePath}" && rm -f "${remotePath}"`);
      return { success: /Success/i.test(out), output: out.trim() };
    }

    const totalBytes = files.reduce((acc, f) => acc + f.bytes.length, 0);
    const createOut = await this.client.shell(`pm install-create ${flagStr} -S ${totalBytes}`);
    const match = createOut.match(/\[(\d+)\]/);
    if (!match) {
      return { success: false, output: `Failed to initialize split install session: ${createOut}` };
    }
    const sessionId = match[1];
    const remotePaths: string[] = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const remotePath = `/data/local/tmp/carpanel_${sessionId}_${i}.apk`;
      remotePaths.push(remotePath);
      await this.client.pushFile(remotePath, f.bytes, (pct) => {
        const overall = Math.round(((i + pct / 100) / files.length) * 100);
        onProgress?.('transferring', overall);
      });
      const writeOut = await this.client.shell(
        `pm install-write -S ${f.bytes.length} ${sessionId} split_${i}.apk "${remotePath}"`,
      );
      if (!/Success/i.test(writeOut)) {
        await this.client.shell(`pm install-abandon ${sessionId} && rm -f ${remotePaths.join(' ')}`).catch(() => undefined);
        return { success: false, output: writeOut.trim() };
      }
    }
    onProgress?.('installing', 100);
    const commitOut = await this.client.shell(`pm install-commit ${sessionId} && rm -f ${remotePaths.join(' ')}`);
    return { success: /Success/i.test(commitOut), output: commitOut.trim() };
  }

  async disconnect(): Promise<void> {
    await this.client.disconnect();
  }
}

export class WirelessPanelDriver implements CarPanelDriver {
  public readonly transport: TransportMode = 'wireless';
  private target: string;
  private prevCpu: CpuSample[] = [];

  constructor(target: string) {
    this.target = target;
  }

  private async postJson<T>(url: string, body: unknown): Promise<T> {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = (await res.json()) as T & { error?: string };
    if (!res.ok) {
      throw new Error(data.error || `Request failed with status ${res.status}`);
    }
    return data;
  }

  async runShell(command: string): Promise<string> {
    const data = await this.postJson<{ output: string }>('/api/adb/shell', {
      target: this.target,
      command,
    });
    return data.output;
  }

  async getDeviceInfo(): Promise<CarDeviceInfo> {
    const out = await this.runShell(PROPS_SHELL_SCRIPT);
    return parseDevicePropsOutput(out, this.target, 'wireless', this.target.split(':')[0]);
  }

  async getTelemetry(): Promise<TelemetrySnapshot> {
    const out = await this.runShell(TELEMETRY_SHELL_SCRIPT);
    const parsed = parseTelemetryOutput(out, this.prevCpu);
    this.prevCpu = parsed.nextCpuSamples;
    return parsed.snapshot;
  }

  async listInstalledApps(includeSystem = false): Promise<InstalledApp[]> {
    const userOut = await this.runShell('pm list packages -3 -f');
    const apps = parsePackagesOutput(userOut, false);
    if (includeSystem) {
      const sysOut = await this.runShell('pm list packages -s -f');
      apps.push(...parsePackagesOutput(sysOut, true));
    }
    return apps;
  }

  async launchApp(packageName: string): Promise<string> {
    return this.runShell(`monkey -p ${packageName} -c android.intent.category.LAUNCHER 1`);
  }

  async forceStopApp(packageName: string): Promise<string> {
    return this.runShell(`am force-stop ${packageName}`);
  }

  async uninstallApp(packageName: string): Promise<string> {
    return this.runShell(`pm uninstall ${packageName}`);
  }

  async installPayloads(
    files: Array<{ name: string; bytes: Uint8Array }>,
    flags: InstallFlags,
    onProgress?: (stage: 'transferring' | 'installing', pct: number) => void,
  ): Promise<{ success: boolean; output: string }> {
    onProgress?.('transferring', 25);
    const encodedFiles = files.map((f) => ({
      name: f.name,
      base64: uint8ToBase64(f.bytes),
    }));
    onProgress?.('transferring', 70);
    const res = await fetch('/api/adb/install', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        target: this.target,
        files: encodedFiles,
        flags,
      }),
    });
    onProgress?.('installing', 100);
    const data = (await res.json()) as { ok?: boolean; output?: string; error?: string };
    return {
      success: Boolean(data.ok),
      output: data.output || data.error || 'Unknown installation response',
    };
  }

  async disconnect(): Promise<void> {
    await fetch('/api/adb/disconnect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: this.target }),
    }).catch(() => undefined);
  }
}

export interface VirtualProfilePreset {
  id: string;
  label: string;
  device: CarDeviceInfo;
  ramTotalMb: number;
  storageTotalGb: number;
  storageUsedGb: number;
}

export const VIRTUAL_HEAD_UNIT_PRESETS: VirtualProfilePreset[] = [
  {
    id: 'teyes_cc3',
    label: 'Teyes CC3 2K 10.2" (Android 10 · arm64-v8a)',
    ramTotalMb: 6144,
    storageTotalGb: 128,
    storageUsedGb: 41.6,
    device: {
      id: 'virtual-teyes-cc3',
      transport: 'virtual',
      model: 'TEYES CC3 2K',
      manufacturer: 'FYT / Unisoc',
      brand: 'TEYES',
      androidVersion: '10',
      sdkLevel: 29,
      abi: 'arm64-v8a',
      supportedAbis: ['arm64-v8a', 'armeabi-v7a', 'armeabi'],
      resolution: '2000x1200',
      densityDpi: 320,
      socHardware: 'Unisoc UIS7862 (8-Core 1.8GHz)',
      kernelVersion: '4.14.133+',
      buildId: 'QP1A.190711.020',
      serial: 'CC32K-884109-HU',
      ipAddress: '192.168.43.112',
    },
  },
  {
    id: 'byd_dilink',
    label: 'BYD DiLink 4.0 Rotating Panel (Android 10 · armeabi-v7a)',
    ramTotalMb: 8192,
    storageTotalGb: 128,
    storageUsedGb: 52.3,
    device: {
      id: 'virtual-byd-dilink',
      transport: 'virtual',
      model: 'DiLink 4.0 15.6"',
      manufacturer: 'BYD Auto',
      brand: 'BYD',
      androidVersion: '10',
      sdkLevel: 29,
      abi: 'armeabi-v7a',
      supportedAbis: ['armeabi-v7a', 'armeabi'],
      resolution: '1920x1080',
      densityDpi: 240,
      socHardware: 'Qualcomm Snapdragon SM6350',
      kernelVersion: '4.19.157-perf',
      buildId: 'DILINK_4.0_2406',
      serial: 'BYD-DL4-009421',
      ipAddress: '192.168.1.88',
    },
  },
  {
    id: 'atoto_s8',
    label: 'ATOTO S8 Ultra Gen2 (Android 12 · arm64-v8a)',
    ramTotalMb: 4096,
    storageTotalGb: 64,
    storageUsedGb: 19.8,
    device: {
      id: 'virtual-atoto-s8',
      transport: 'virtual',
      model: 'ATOTO S8 Ultra Plus',
      manufacturer: 'ATOTO',
      brand: 'ATOTO',
      androidVersion: '12',
      sdkLevel: 31,
      abi: 'arm64-v8a',
      supportedAbis: ['arm64-v8a', 'armeabi-v7a'],
      resolution: '1280x720',
      densityDpi: 213,
      socHardware: 'Unisoc UIS7862S',
      kernelVersion: '4.14.199',
      buildId: 'S8G2A78U-2024',
      serial: 'ATOTO-S8U-3319',
      ipAddress: '172.20.10.4',
    },
  },
];

export class VirtualHeadUnitDriver implements CarPanelDriver {
  public readonly transport: TransportMode = 'virtual';
  private preset: VirtualProfilePreset;
  private startTime = Date.now();
  private apps: InstalledApp[];

  constructor(preset: VirtualProfilePreset) {
    this.preset = preset;
    this.apps = [
      {
        packageName: 'com.waze',
        apkPath: '/data/app/com.waze/base.apk',
        isSystem: false,
        versionName: '4.104.0.1',
        isAutomotiveCapable: true,
      },
      {
        packageName: 'com.spotify.music',
        apkPath: '/data/app/com.spotify.music/base.apk',
        isSystem: false,
        versionName: '8.9.42',
        isAutomotiveCapable: true,
      },
      {
        packageName: 'org.prowl.torque',
        apkPath: '/data/app/org.prowl.torque/base.apk',
        isSystem: false,
        versionName: '1.12.100',
        isAutomotiveCapable: true,
      },
      {
        packageName: 'com.google.android.apps.maps',
        apkPath: '/data/app/com.google.android.apps.maps/base.apk',
        isSystem: false,
        versionName: '11.132.0102',
        isAutomotiveCapable: true,
      },
      {
        packageName: 'com.syu.canbus',
        apkPath: '/system/app/SYUCanbus/SYUCanbus.apk',
        isSystem: true,
        versionName: '2.4.18',
        isAutomotiveCapable: true,
      },
      {
        packageName: 'com.android.car.radio',
        apkPath: '/system/priv-app/CarRadio/CarRadio.apk',
        isSystem: true,
        versionName: '1.8.0',
        isAutomotiveCapable: true,
      },
    ];
  }

  async getDeviceInfo(): Promise<CarDeviceInfo> {
    return { ...this.preset.device };
  }

  async getTelemetry(): Promise<TelemetrySnapshot> {
    const t = (Date.now() - this.startTime) / 1000;
    const baseCpu = 22 + Math.round(Math.sin(t * 0.45) * 9 + Math.cos(t * 0.9) * 5);
    const cores = Array.from({ length: 8 }, (_, idx) =>
      Math.max(4, Math.min(96, baseCpu + Math.round(Math.sin(t * 0.7 + idx * 1.1) * 14))),
    );
    const ramUsedMb = Math.round(this.preset.ramTotalMb * 0.46 + Math.sin(t * 0.25) * 180);
    const cpuTempC = Number((46.2 + Math.sin(t * 0.18) * 3.4).toFixed(1));
    const voltage = Number((13.95 + Math.sin(t * 0.3) * 0.18).toFixed(2));

    return {
      timestamp: Date.now(),
      cpuTotalPct: Math.max(5, Math.min(95, baseCpu)),
      cpuCorePcts: cores,
      ramUsedMb,
      ramTotalMb: this.preset.ramTotalMb,
      ramCachedMb: Math.round(this.preset.ramTotalMb * 0.18),
      storageUsedGb: this.preset.storageUsedGb,
      storageTotalGb: this.preset.storageTotalGb,
      cpuTempC,
      batteryOrAccVoltageV: voltage,
      powerSource: 'ACC 12V Alternator Rail',
      uptimeSeconds: 1840 + Math.floor(t),
      wifiSsid: 'CarHotspot-5G',
      wifiRssiDbm: -48 + Math.round(Math.sin(t * 0.4) * 3),
      bluetoothEnabled: true,
      topProcesses: [
        { pid: 1412, name: 'com.waze', cpuPct: Number((8.4 + Math.sin(t) * 1.5).toFixed(1)), memMb: 312 },
        { pid: 1820, name: 'com.spotify.music', cpuPct: Number((5.2 + Math.cos(t) * 1.2).toFixed(1)), memMb: 248 },
        { pid: 894, name: 'surfaceflinger', cpuPct: 4.1, memMb: 190 },
        { pid: 2210, name: 'com.syu.canbus', cpuPct: 1.8, memMb: 86 },
        { pid: 412, name: 'adbd', cpuPct: 0.9, memMb: 24 },
      ],
    };
  }

  async listInstalledApps(includeSystem = false): Promise<InstalledApp[]> {
    return this.apps.filter((a) => includeSystem || !a.isSystem);
  }

  async launchApp(packageName: string): Promise<string> {
    return `Events injected: 1\nLaunched ${packageName} on ${this.preset.device.model}`;
  }

  async forceStopApp(packageName: string): Promise<string> {
    return `Stopped ${packageName}`;
  }

  async uninstallApp(packageName: string): Promise<string> {
    this.apps = this.apps.filter((a) => a.packageName !== packageName);
    return `Success (uninstalled ${packageName})`;
  }

  async runShell(command: string): Promise<string> {
    const cmd = command.trim();
    if (cmd.startsWith('getprop')) {
      return `[ro.product.model]: [${this.preset.device.model}]\n[ro.build.version.release]: [${this.preset.device.androidVersion}]\n[ro.product.cpu.abi]: [${this.preset.device.abi}]`;
    }
    if (cmd.startsWith('pm list packages')) {
      return this.apps.map((a) => `package:${a.apkPath}=${a.packageName}`).join('\n');
    }
    return `Executed on ${this.preset.device.model}: ${cmd}`;
  }

  async installPayloads(
    files: Array<{ name: string; bytes: Uint8Array }>,
    flags: InstallFlags,
    onProgress?: (stage: 'transferring' | 'installing', pct: number) => void,
  ): Promise<{ success: boolean; output: string }> {
    for (let pct = 15; pct <= 100; pct += 25) {
      onProgress?.('transferring', Math.min(100, pct));
      await new Promise((r) => setTimeout(r, 160));
    }
    onProgress?.('installing', 100);
    await new Promise((r) => setTimeout(r, 320));

    const baseName = files[0]?.name.replace(/\.(apk(\.1)?|bin|carapk|xapk|apkm|apks|mp4)$/i, '') || 'custom.car.app';
    const pkgGuess = baseName.includes('.') ? baseName.toLowerCase() : `com.carpanel.${baseName.toLowerCase().replace(/[^a-z0-9]/g, '')}`;
    const existing = this.apps.find((a) => a.packageName === pkgGuess);
    if (existing && !flags.replace) {
      return { success: false, output: `Failure [INSTALL_FAILED_ALREADY_EXISTS: ${pkgGuess}]` };
    }
    if (!existing) {
      this.apps.unshift({
        packageName: pkgGuess,
        apkPath: `/data/app/${pkgGuess}/base.apk`,
        isSystem: false,
        versionName: 'Car-Ready',
        isAutomotiveCapable: true,
      });
    }
    return {
      success: true,
      output: `Success (installed ${pkgGuess} via ${files.length} payload${files.length > 1 ? 's' : ''})`,
    };
  }

  async disconnect(): Promise<void> {
    // Nothing to close for test bench
  }
}
