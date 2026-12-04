import JSZip from 'jszip';

// Minimal ASN.1 DER encoder for valid PKCS#7 / X.509 v1 JAR APK signing (META-INF/CARPANEL.RSA)

function derLength(len: number): Uint8Array {
  if (len < 0x80) return new Uint8Array([len]);
  const bytes: number[] = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return new Uint8Array([0x80 | bytes.length, ...bytes]);
}

function derTag(tag: number, content: Uint8Array): Uint8Array {
  const len = derLength(content.length);
  const out = new Uint8Array(1 + len.length + content.length);
  out[0] = tag;
  out.set(len, 1);
  out.set(content, 1 + len.length);
  return out;
}

function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((acc, a) => acc + a.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

function derSeq(...items: Uint8Array[]): Uint8Array {
  return derTag(0x30, concatBytes(...items));
}

function derSet(...items: Uint8Array[]): Uint8Array {
  return derTag(0x31, concatBytes(...items));
}

function derOid(oidBytes: number[]): Uint8Array {
  return derTag(0x06, new Uint8Array(oidBytes));
}

function derInt(bytes: Uint8Array): Uint8Array {
  const needsZero = bytes.length === 0 || (bytes[0] & 0x80) !== 0;
  const payload = needsZero ? concatBytes(new Uint8Array([0x00]), bytes) : bytes;
  return derTag(0x02, payload);
}

function derOctet(bytes: Uint8Array): Uint8Array {
  return derTag(0x04, bytes);
}

function derBitString(bytes: Uint8Array): Uint8Array {
  return derTag(0x03, concatBytes(new Uint8Array([0x00]), bytes));
}

function derPrintable(str: string): Uint8Array {
  return derTag(0x13, new TextEncoder().encode(str));
}

function derUtcTime(yymmddhhmmss: string): Uint8Array {
  return derTag(0x17, new TextEncoder().encode(`${yymmddhhmmss}Z`));
}

// OIDs
const OID_RSA_ENCRYPTION = [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01]; // 1.2.840.113549.1.1.1
const OID_SHA256_WITH_RSA = [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0b]; // 1.2.840.113549.1.1.11
const OID_SHA256 = [0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01]; // 2.16.840.1.101.3.4.2.1
const OID_PKCS7_DATA = [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x07, 0x01]; // 1.2.840.113549.1.7.1
const OID_PKCS7_SIGNED_DATA = [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x07, 0x02]; // 1.2.840.113549.1.7.2
const OID_CN = [0x55, 0x04, 0x03]; // 2.5.4.3

function base64UrlToUint8(b64u: string): Uint8Array {
  const b64 = b64u.replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function uint8ToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return btoa(parts.join(''));
}

async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return new Uint8Array(digest);
}

async function buildSelfSignedCertAndPkcs7(
  sfBytes: Uint8Array,
): Promise<{ pkcs7Der: Uint8Array; fingerprint: string }> {
  const keyPair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([0x01, 0x00, 0x01]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  );

  const jwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const modulus = base64UrlToUint8(jwk.n!);
  const exponent = base64UrlToUint8(jwk.e!);

  const rsaPubKeySeq = derSeq(derInt(modulus), derInt(exponent));
  const algRsaEnc = derSeq(derOid(OID_RSA_ENCRYPTION), derTag(0x05, new Uint8Array(0)));
  const subjectPubKeyInfo = derSeq(algRsaEnc, derBitString(rsaPubKeySeq));

  const nameRdn = derSeq(derSet(derSeq(derOid(OID_CN), derPrintable('CarPanel Bridge Signer'))));
  const serialBytes = new Uint8Array([0x43, 0x41, 0x52, 0x01]);
  const algSha256Rsa = derSeq(derOid(OID_SHA256_WITH_RSA), derTag(0x05, new Uint8Array(0)));
  const validity = derSeq(derUtcTime('250101000000'), derUtcTime('450101000000'));

  const tbsCert = derSeq(
    derTag(0xa0, derInt(new Uint8Array([0x02]))), // v3
    derInt(serialBytes),
    algSha256Rsa,
    nameRdn,
    validity,
    nameRdn,
    subjectPubKeyInfo,
  );

  const certSig = new Uint8Array(
    await crypto.subtle.sign('RSASSA-PKCS1-v1_5', keyPair.privateKey, tbsCert as BufferSource),
  );
  const x509Cert = derSeq(tbsCert, algSha256Rsa, derBitString(certSig));

  const sfSig = new Uint8Array(
    await crypto.subtle.sign('RSASSA-PKCS1-v1_5', keyPair.privateKey, sfBytes as BufferSource),
  );

  const algSha256 = derSeq(derOid(OID_SHA256), derTag(0x05, new Uint8Array(0)));
  const issuerAndSerial = derSeq(nameRdn, derInt(serialBytes));

  const signerInfo = derSeq(
    derInt(new Uint8Array([0x01])),
    issuerAndSerial,
    algSha256,
    algRsaEnc,
    derOctet(sfSig),
  );

  const signedData = derSeq(
    derInt(new Uint8Array([0x01])),
    derSet(algSha256),
    derSeq(derOid(OID_PKCS7_DATA)),
    derTag(0xa0, x509Cert),
    derSet(signerInfo),
  );

  const contentInfo = derSeq(derOid(OID_PKCS7_SIGNED_DATA), derTag(0xa0, signedData));
  const certHash = await sha256(x509Cert);
  const fingerprint = Array.from(certHash.slice(0, 8))
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join(':');

  return { pkcs7Der: contentInfo, fingerprint };
}

export async function signApkZipV1(zip: JSZip): Promise<string> {
  // Remove previous META-INF signature entries
  for (const name of Object.keys(zip.files)) {
    if (name.startsWith('META-INF/')) {
      zip.remove(name);
    }
  }

  const manifestLines: string[] = ['Manifest-Version: 1.0', 'Created-By: CarPanel Bridge Signer', ''];
  const sfEntries: string[] = [];

  const fileNames = Object.keys(zip.files)
    .filter((n) => !zip.files[n].dir)
    .sort();

  for (const name of fileNames) {
    const content = await zip.file(name)!.async('uint8array');
    const digestB64 = uint8ToBase64(await sha256(content));
    const entryBlock = `Name: ${name}\r\nSHA-256-Digest: ${digestB64}\r\n\r\n`;
    manifestLines.push(`Name: ${name}`, `SHA-256-Digest: ${digestB64}`, '');

    const entryDigest = uint8ToBase64(await sha256(new TextEncoder().encode(entryBlock)));
    sfEntries.push(`Name: ${name}\r\nSHA-256-Digest: ${entryDigest}\r\n\r\n`);
  }

  const manifestText = manifestLines.join('\r\n');
  const manifestBytes = new TextEncoder().encode(manifestText);
  const manifestDigestB64 = uint8ToBase64(await sha256(manifestBytes));

  const sfHeader = [
    'Signature-Version: 1.0',
    `SHA-256-Digest-Manifest: ${manifestDigestB64}`,
    'Created-By: CarPanel Bridge Signer',
    '',
    '',
  ].join('\r\n');

  const sfText = sfHeader + sfEntries.join('');
  const sfBytes = new TextEncoder().encode(sfText);

  const { pkcs7Der, fingerprint } = await buildSelfSignedCertAndPkcs7(sfBytes);

  zip.file('META-INF/MANIFEST.MF', manifestBytes);
  zip.file('META-INF/CARPANEL.SF', sfBytes);
  zip.file('META-INF/CARPANEL.RSA', pkcs7Der);

  return fingerprint;
}
