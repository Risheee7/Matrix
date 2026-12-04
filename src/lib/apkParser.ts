import JSZip from 'jszip';
import type { ApkInspectionResult, CarDeviceInfo } from '../types/carPanel';

const RES_STRING_POOL_TYPE = 0x0001;
const RES_XML_START_ELEMENT_TYPE = 0x0102;

interface ParsedManifest {
  packageName: string;
  appLabel: string;
  versionName: string;
  versionCode: number;
  minSdk: number;
  targetSdk: number;
  permissions: string[];
  hasAutomotiveMetadata: boolean;
  hasCarLauncherCategory: boolean;
}

function readUtf8String(view: DataView, offset: number): string {
  let pos = offset;
  const u16len = view.getUint8(pos);
  pos += (u16len & 0x80) !== 0 ? 2 : 1;
  let byteLen = view.getUint8(pos);
  if ((byteLen & 0x80) !== 0) {
    byteLen = ((byteLen & 0x7f) << 8) | view.getUint8(pos + 1);
    pos += 2;
  } else {
    pos += 1;
  }
  const slice = new Uint8Array(view.buffer, view.byteOffset + pos, Math.min(byteLen, view.byteLength - pos));
  return new TextDecoder('utf-8').decode(slice);
}

function readUtf16String(view: DataView, offset: number): string {
  let pos = offset;
  let len = view.getUint16(pos, true);
  if ((len & 0x8000) !== 0) {
    len = ((len & 0x7fff) << 16) | view.getUint16(pos + 2, true);
    pos += 4;
  } else {
    pos += 2;
  }
  const byteLen = Math.min(len * 2, Math.max(0, view.byteLength - pos));
  const slice = new Uint8Array(view.buffer, view.byteOffset + pos, byteLen);
  return new TextDecoder('utf-16le').decode(slice);
}

export function parseBinaryAndroidManifest(bytes: Uint8Array): ParsedManifest {
  const result: ParsedManifest = {
    packageName: '',
    appLabel: '',
    versionName: '',
    versionCode: 0,
    minSdk: 21,
    targetSdk: 33,
    permissions: [],
    hasAutomotiveMetadata: false,
    hasCarLauncherCategory: false,
  };

  if (bytes.byteLength < 16) return result;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const strings: string[] = [];

  let offset = 8; // Skip ResXMLTree_header (type, headerSize, size)
  while (offset + 8 <= bytes.byteLength) {
    const chunkType = view.getUint16(offset, true);
    const headerSize = view.getUint16(offset + 2, true);
    const chunkSize = view.getUint32(offset + 4, true);
    if (chunkSize < 8 || offset + chunkSize > bytes.byteLength) break;

    if (chunkType === RES_STRING_POOL_TYPE && offset + 28 <= bytes.byteLength) {
      const stringCount = view.getUint32(offset + 8, true);
      const flags = view.getUint32(offset + 16, true);
      const stringsStart = view.getUint32(offset + 20, true);
      const isUtf8 = (flags & (1 << 8)) !== 0;

      for (let i = 0; i < stringCount; i++) {
        const idxPos = offset + headerSize + i * 4;
        if (idxPos + 4 > bytes.byteLength) break;
        const strOff = offset + stringsStart + view.getUint32(idxPos, true);
        if (strOff >= bytes.byteLength) {
          strings.push('');
          continue;
        }
        try {
          strings.push(isUtf8 ? readUtf8String(view, strOff) : readUtf16String(view, strOff));
        } catch {
          strings.push('');
        }
      }
    } else if (chunkType === RES_XML_START_ELEMENT_TYPE && offset + 36 <= bytes.byteLength) {
      const nameIdx = view.getInt32(offset + 20, true);
      const attrStart = view.getUint16(offset + 24, true);
      const attrSize = view.getUint16(offset + 26, true);
      const attrCount = view.getUint16(offset + 28, true);
      const tagName = strings[nameIdx] || '';

      const attrs: Record<string, { strVal: string; intVal: number; type: number }> = {};
      for (let a = 0; a < attrCount; a++) {
        const aOff = offset + 16 + attrStart + a * attrSize;
        if (aOff + 20 > bytes.byteLength) break;
        const aNameIdx = view.getInt32(aOff + 4, true);
        const aRawValIdx = view.getInt32(aOff + 8, true);
        const aType = view.getUint8(aOff + 15);
        const aData = view.getInt32(aOff + 16, true);
        const attrName = strings[aNameIdx] || '';
        const strVal = aRawValIdx >= 0 ? (strings[aRawValIdx] || '') : (aType === 3 ? (strings[aData] || '') : '');
        attrs[attrName] = { strVal, intVal: aData, type: aType };
      }

      if (tagName === 'manifest') {
        if (attrs.package?.strVal) result.packageName = attrs.package.strVal;
        if (attrs.versionName?.strVal) result.versionName = attrs.versionName.strVal;
        if (attrs.versionCode) result.versionCode = attrs.versionCode.intVal >>> 0;
      } else if (tagName === 'uses-sdk') {
        if (attrs.minSdkVersion) result.minSdk = attrs.minSdkVersion.intVal || result.minSdk;
        if (attrs.targetSdkVersion) result.targetSdk = attrs.targetSdkVersion.intVal || result.targetSdk;
      } else if (tagName === 'uses-permission' && attrs.name?.strVal) {
        result.permissions.push(attrs.name.strVal);
      } else if (tagName === 'uses-feature' && attrs.name?.strVal.includes('automotive')) {
        result.hasAutomotiveMetadata = true;
      } else if (tagName === 'meta-data' && attrs.name?.strVal.includes('com.google.android.gms.car')) {
        result.hasAutomotiveMetadata = true;
      } else if (tagName === 'category' && attrs.name?.strVal.includes('CAR_MODE')) {
        result.hasCarLauncherCategory = true;
      } else if (tagName === 'application' && attrs.label?.strVal && !result.appLabel) {
        result.appLabel = attrs.label.strVal;
      }
    }

    offset += chunkSize;
  }

  // Fallback text scan for plain XML or partial manifests
  if (!result.packageName) {
    const rawAscii = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    const pkgMatch = rawAscii.match(/package="([a-zA-Z0-9_.]+)"/);
    if (pkgMatch) result.packageName = pkgMatch[1];
  }

  return result;
}

function detectContainerType(fileName: string): ApkInspectionResult['containerType'] {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.xapk')) return 'xapk';
  if (lower.endsWith('.apkm')) return 'apkm';
  if (lower.endsWith('.apks')) return 'apks';
  if (lower.endsWith('.apk')) return 'apk';
  if (lower.endsWith('.zip')) return 'zip';
  return 'custom';
}

export async function inspectCarPackageFile(
  file: File,
  connectedDevice?: CarDeviceInfo | null,
): Promise<ApkInspectionResult> {
  const buffer = await file.arrayBuffer();
  const containerType = detectContainerType(file.name);
  let zip: JSZip;

  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new Error(`"${file.name}" is not a valid APK/ZIP container.`);
  }

  const entryNames = Object.keys(zip.files);
  const splitApkNames = entryNames.filter((n) => n.toLowerCase().endsWith('.apk') && !n.includes('/'));

  let manifest: ParsedManifest = {
    packageName: '',
    appLabel: '',
    versionName: '',
    versionCode: 0,
    minSdk: 21,
    targetSdk: 33,
    permissions: [],
    hasAutomotiveMetadata: false,
    hasCarLauncherCategory: false,
  };

  const abis = new Set<string>();
  let isSigned = entryNames.some((n) => /^META-INF\/.+\.(RSA|DSA|EC)$/i.test(n));

  // If this is a split container (.xapk / .apkm / .apks / .zip containing APKs)
  if (splitApkNames.length > 0 && !zip.file('AndroidManifest.xml')) {
    const xapkManifest = zip.file('manifest.json');
    if (xapkManifest) {
      try {
        const meta = JSON.parse(await xapkManifest.async('string')) as {
          package_name?: string;
          name?: string;
          version_name?: string;
          version_code?: string | number;
          min_sdk_version?: string | number;
          target_sdk_version?: string | number;
          permissions?: string[];
        };
        manifest.packageName = meta.package_name || '';
        manifest.appLabel = meta.name || '';
        manifest.versionName = meta.version_name || '';
        manifest.versionCode = Number(meta.version_code) || 0;
        manifest.minSdk = Number(meta.min_sdk_version) || 21;
        manifest.targetSdk = Number(meta.target_sdk_version) || 33;
        if (Array.isArray(meta.permissions)) manifest.permissions = meta.permissions;
      } catch {
        // Ignore malformed manifest.json
      }
    }

    const apkmInfo = zip.file('info.json');
    if (apkmInfo && !manifest.packageName) {
      try {
        const meta = JSON.parse(await apkmInfo.async('string')) as {
          pname?: string;
          app_name?: string;
          release_version?: string;
          versioncode?: string | number;
        };
        manifest.packageName = meta.pname || '';
        manifest.appLabel = meta.app_name || '';
        manifest.versionName = meta.release_version || '';
        manifest.versionCode = Number(meta.versioncode) || 0;
      } catch {
        // Ignore malformed info.json
      }
    }

    // Inspect base.apk inside split bundle
    const baseEntryName =
      splitApkNames.find((n) => n.toLowerCase() === 'base.apk') ||
      splitApkNames.find((n) => n.toLowerCase().endsWith('.apk'));

    if (baseEntryName) {
      const baseBytes = await zip.file(baseEntryName)!.async('uint8array');
      const baseZip = await JSZip.loadAsync(baseBytes);
      const innerManifest = baseZip.file('AndroidManifest.xml');
      if (innerManifest) {
        const parsed = parseBinaryAndroidManifest(await innerManifest.async('uint8array'));
        manifest = {
          ...parsed,
          packageName: manifest.packageName || parsed.packageName,
          appLabel: manifest.appLabel || parsed.appLabel,
          versionName: manifest.versionName || parsed.versionName,
          versionCode: manifest.versionCode || parsed.versionCode,
        };
      }
      isSigned = Object.keys(baseZip.files).some((n) => /^META-INF\/.+\.(RSA|DSA|EC)$/i.test(n));
      for (const n of Object.keys(baseZip.files)) {
        const m = n.match(/^lib\/([^/]+)\//);
        if (m) abis.add(m[1]);
      }
    }

    for (const sName of splitApkNames) {
      if (/arm64_v8a|arm64-v8a/i.test(sName)) abis.add('arm64-v8a');
      if (/armeabi_v7a|armeabi-v7a/i.test(sName)) abis.add('armeabi-v7a');
      if (/x86_64/i.test(sName)) abis.add('x86_64');
      else if (/x86/i.test(sName)) abis.add('x86');
    }
  } else {
    const manifestFile = zip.file('AndroidManifest.xml');
    if (manifestFile) {
      manifest = parseBinaryAndroidManifest(await manifestFile.async('uint8array'));
    }
    for (const n of entryNames) {
      const m = n.match(/^lib\/([^/]+)\//);
      if (m) abis.add(m[1]);
    }
    if (zip.file('res/xml/automotive_app_desc.xml')) {
      manifest.hasAutomotiveMetadata = true;
    }
  }

  const abiList = abis.size > 0 ? Array.from(abis) : ['universal (noarch)'];
  const compatibilityNotes: ApkInspectionResult['compatibilityNotes'] = [];

  if (splitApkNames.length > 1) {
    compatibilityNotes.push({
      level: 'warn',
      message: `Split bundle detected (${splitApkNames.length} APKs). Convert to unified APK or install directly via ADB split session.`,
    });
  }

  if (!manifest.hasAutomotiveMetadata) {
    compatibilityNotes.push({
      level: 'warn',
      message: 'Standard phone/tablet APK without automotive descriptor. Enable Car Launcher injection to surface on car dashboards.',
    });
  } else {
    compatibilityNotes.push({
      level: 'ok',
      message: 'Contains Android Automotive / Car Mode descriptor.',
    });
  }

  if (connectedDevice) {
    if (manifest.minSdk > connectedDevice.sdkLevel) {
      compatibilityNotes.push({
        level: 'error',
        message: `Requires Android API ${manifest.minSdk}, but ${connectedDevice.model} runs API ${connectedDevice.sdkLevel} (Android ${connectedDevice.androidVersion}).`,
      });
    } else {
      compatibilityNotes.push({
        level: 'ok',
        message: `SDK level compatible (minSdk ${manifest.minSdk} <= panel API ${connectedDevice.sdkLevel}).`,
      });
    }

    if (abis.size > 0) {
      const hasMatch = connectedDevice.supportedAbis.some((a) => abis.has(a));
      if (!hasMatch) {
        compatibilityNotes.push({
          level: 'error',
          message: `ABI mismatch: APK includes [${abiList.join(', ')}], but car panel supports [${connectedDevice.supportedAbis.join(', ')}].`,
        });
      } else {
        compatibilityNotes.push({
          level: 'ok',
          message: `Native ABI compatible with ${connectedDevice.abi}.`,
        });
      }
    }
  }

  const fallbackLabel = file.name.replace(/\.(apk(\.1)?|xapk|apkm|apks|bin|carapk|zip)$/i, '');

  return {
    fileName: file.name,
    fileSize: file.size,
    containerType,
    packageName: manifest.packageName || `com.carpanel.pkg.${fallbackLabel.toLowerCase().replace(/[^a-z0-9]/g, '')}`,
    appLabel: manifest.appLabel || fallbackLabel,
    versionName: manifest.versionName || '1.0.0',
    versionCode: manifest.versionCode || 1,
    minSdk: manifest.minSdk,
    targetSdk: manifest.targetSdk,
    abis: abiList,
    permissions: manifest.permissions,
    hasAutomotiveMetadata: manifest.hasAutomotiveMetadata,
    hasCarLauncherCategory: manifest.hasCarLauncherCategory,
    isSigned,
    splitApkNames,
    rawEntriesCount: entryNames.length,
    compatibilityNotes,
  };
}
