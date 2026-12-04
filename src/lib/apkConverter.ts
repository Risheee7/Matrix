import JSZip from 'jszip';
import type {
  ApkInspectionResult,
  ConversionOptions,
  ConvertedCarPackage,
} from '../types/carPanel';
import { signApkZipV1 } from './apkSigner';

function resolveTargetExtension(options: ConversionOptions): string {
  if (options.targetExtension === 'custom') {
    const cleaned = options.customExtension.trim();
    if (!cleaned) return '.apk';
    return cleaned.startsWith('.') ? cleaned : `.${cleaned}`;
  }
  return options.targetExtension;
}

function buildAutomotiveDescriptorXml(): string {
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<automotiveApp>',
    '  <uses name="media" />',
    '  <uses name="notification" />',
    '  <uses name="template" />',
    '</automotiveApp>',
    '',
  ].join('\n');
}

export async function convertApkForCarPanel(
  sourceFile: File,
  inspection: ApkInspectionResult,
  options: ConversionOptions,
): Promise<ConvertedCarPackage> {
  const sourceBuffer = await sourceFile.arrayBuffer();
  const sourceBytes = new Uint8Array(sourceBuffer);
  const targetExt = resolveTargetExtension(options);
  const appliedSteps: string[] = [];

  const cleanStem = sourceFile.name.replace(/\.(apk(\.1)?|xapk|apkm|apks|bin|carapk|mp4|zip)$/i, '');
  const outputFileName = `${cleanStem}_car${targetExt}`;

  const isSplitBundle = inspection.splitApkNames.length > 1;
  const needsInternalApkModification =
    options.injectCarLauncherFlags || options.reSignPackage || isSplitBundle;

  // Fast path: Pure container/extension conversion keeping exact original developer APK signature intact
  if (!needsInternalApkModification && targetExt !== '.xapk') {
    appliedSteps.push(`Preserved original developer APK signature (v1/v2/v3 intact)`);
    appliedSteps.push(`Repackaged container extension to ${targetExt} for ${options.oemPreset.toUpperCase()} panel`);

    const blob = new Blob([sourceBytes], { type: 'application/octet-stream' });
    return {
      outputFileName,
      outputSize: blob.size,
      outputExtension: targetExt,
      blob,
      installPayloads: [{ name: `${cleanStem}.apk`, bytes: sourceBytes }],
      appliedSteps,
      signedWithCert: 'Original Developer Signature',
    };
  }

  const rootZip = await JSZip.loadAsync(sourceBytes);
  const installPayloads: Array<{ name: string; bytes: Uint8Array }> = [];
  let signedWithCert = 'Original Developer Signature';

  if (isSplitBundle) {
    const apkEntries = Object.keys(rootZip.files).filter((n) => n.toLowerCase().endsWith('.apk'));
    const baseName = apkEntries.find((n) => /base\.apk$/i.test(n)) || apkEntries[0];
    const targetAbiToken = options.targetAbi.replace(/-/g, '_');

    // Collect matching splits for ADB multi-install
    for (const entryName of apkEntries) {
      const isBase = entryName === baseName;
      const isTargetAbi = entryName.includes(targetAbiToken) || entryName.includes(options.targetAbi);
      const isOtherAbi =
        /(arm64|armeabi|x86)/i.test(entryName) && !isTargetAbi;
      if (isBase || !isOtherAbi) {
        const bytes = await rootZip.file(entryName)!.async('uint8array');
        installPayloads.push({ name: entryName, bytes });
      }
    }
    appliedSteps.push(
      `Filtered ${installPayloads.length} split APK payload(s) for ${options.targetAbi} head unit architecture`,
    );

    if (targetExt === '.xapk') {
      const outZip = new JSZip();
      for (const p of installPayloads) {
        outZip.file(p.name, p.bytes);
      }
      outZip.file(
        'manifest.json',
        JSON.stringify(
          {
            xapk_version: 2,
            package_name: inspection.packageName,
            name: inspection.appLabel,
            version_name: inspection.versionName,
            version_code: String(inspection.versionCode),
            split_apks: installPayloads.map((p) => ({
              file: p.name,
              id: p.name.replace(/\.apk$/i, ''),
            })),
          },
          null,
          2,
        ),
      );
      const outBytes = await outZip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
      appliedSteps.push(`Built unified .xapk split bundle for CarPanel / XAPK installers`);
      return {
        outputFileName,
        outputSize: outBytes.byteLength,
        outputExtension: targetExt,
        blob: new Blob([outBytes as BlobPart], { type: 'application/octet-stream' }),
        installPayloads,
        appliedSteps,
        signedWithCert: 'Original Split Signatures',
      };
    }

    // Merge base + selected split APKs into a single unified APK file for OEM USB file managers
    const baseZip = await JSZip.loadAsync(installPayloads[0].bytes);
    for (let i = 1; i < installPayloads.length; i++) {
      const splitZip = await JSZip.loadAsync(installPayloads[i].bytes);
      for (const fName of Object.keys(splitZip.files)) {
        const entry = splitZip.file(fName);
        if (!entry || entry.dir) continue;
        if (fName === 'AndroidManifest.xml' || fName.startsWith('META-INF/')) continue;
        const data = await entry.async('uint8array');
        baseZip.file(fName, data, {
          compression: fName.endsWith('.so') || fName.endsWith('.arsc') ? 'STORE' : 'DEFLATE',
        });
      }
    }
    appliedSteps.push(`Merged split native libraries & density resources into single installable APK`);

    if (options.injectCarLauncherFlags) {
      baseZip.file('res/xml/automotive_app_desc.xml', buildAutomotiveDescriptorXml());
      baseZip.file(
        'assets/carpanel_profile.json',
        JSON.stringify(
          {
            oemPreset: options.oemPreset,
            targetAbi: options.targetAbi,
            convertedAt: new Date().toISOString(),
            packageName: inspection.packageName,
          },
          null,
          2,
        ),
      );
      appliedSteps.push(`Injected Android Automotive descriptor (res/xml/automotive_app_desc.xml)`);
    }

    signedWithCert = await signApkZipV1(baseZip);
    appliedSteps.push(`Signed unified package with v1 JAR RSA-2048 cert (${signedWithCert})`);

    const unifiedBytes = await baseZip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    appliedSteps.push(`Exported unified binary with ${targetExt} extension`);

    return {
      outputFileName,
      outputSize: unifiedBytes.byteLength,
      outputExtension: targetExt,
      blob: new Blob([unifiedBytes as BlobPart], { type: 'application/octet-stream' }),
      installPayloads: installPayloads.length > 1 ? installPayloads : [{ name: `${cleanStem}.apk`, bytes: unifiedBytes }],
      appliedSteps,
      signedWithCert,
    };
  }

  // Single APK modification path
  if (options.injectCarLauncherFlags) {
    rootZip.file('res/xml/automotive_app_desc.xml', buildAutomotiveDescriptorXml());
    rootZip.file(
      'assets/carpanel_profile.json',
      JSON.stringify(
        {
          oemPreset: options.oemPreset,
          targetAbi: options.targetAbi,
          convertedAt: new Date().toISOString(),
          packageName: inspection.packageName,
        },
        null,
        2,
      ),
    );
    appliedSteps.push(`Injected Car Launcher & Android Auto descriptor metadata`);
  }

  if (options.reSignPackage || options.injectCarLauncherFlags) {
    signedWithCert = await signApkZipV1(rootZip);
    appliedSteps.push(`Re-signed APK archive (SHA-256 RSA-2048 fingerprint ${signedWithCert})`);
  }

  const outBytes = await rootZip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });

  if (targetExt === '.xapk') {
    const wrapperZip = new JSZip();
    wrapperZip.file('base.apk', outBytes);
    wrapperZip.file(
      'manifest.json',
      JSON.stringify(
        {
          xapk_version: 2,
          package_name: inspection.packageName,
          name: inspection.appLabel,
          version_name: inspection.versionName,
          version_code: String(inspection.versionCode),
          split_apks: [{ file: 'base.apk', id: 'base' }],
        },
        null,
        2,
      ),
    );
    const xapkBytes = await wrapperZip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    appliedSteps.push(`Wrapped APK inside .xapk archive with manifest.json`);
    return {
      outputFileName,
      outputSize: xapkBytes.byteLength,
      outputExtension: targetExt,
      blob: new Blob([xapkBytes as BlobPart], { type: 'application/octet-stream' }),
      installPayloads: [{ name: 'base.apk', bytes: outBytes }],
      appliedSteps,
      signedWithCert,
    };
  }

  appliedSteps.push(`Output package formatted with ${targetExt} extension for ${options.oemPreset} installer`);

  return {
    outputFileName,
    outputSize: outBytes.byteLength,
    outputExtension: targetExt,
    blob: new Blob([outBytes as BlobPart], { type: 'application/octet-stream' }),
    installPayloads: [{ name: `${cleanStem}.apk`, bytes: outBytes }],
    appliedSteps,
    signedWithCert,
  };
}

export async function createSampleCarApkFile(): Promise<File> {
  const zip = new JSZip();
  zip.file(
    'AndroidManifest.xml',
    '<manifest package="com.carpanel.obd.monitor" versionName="2.4.0" versionCode="20400"><uses-sdk minSdkVersion="24" targetSdkVersion="33" /></manifest>',
  );
  zip.file('classes.dex', new Uint8Array([0x64, 0x65, 0x78, 0x0a, 0x30, 0x33, 0x35, 0x00]));
  zip.file('lib/arm64-v8a/libobd_bridge.so', new Uint8Array([0x7f, 0x45, 0x4c, 0x46]));
  zip.file('lib/armeabi-v7a/libobd_bridge.so', new Uint8Array([0x7f, 0x45, 0x4c, 0x46]));
  await signApkZipV1(zip);
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  return new File([bytes as BlobPart], 'OBD_Dashboard_v2.4.apk', {
    type: 'application/vnd.android.package-archive',
  });
}
