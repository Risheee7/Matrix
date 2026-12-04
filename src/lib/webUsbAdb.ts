// Browser WebUSB ADB Protocol Implementation

interface WebUsbEndpoint {
  endpointNumber: number;
  direction: 'in' | 'out';
  type: 'bulk' | 'interrupt' | 'isochronous';
  packetSize: number;
}

interface WebUsbAlternateInterface {
  interfaceClass: number;
  interfaceSubclass: number;
  interfaceProtocol: number;
  endpoints: WebUsbEndpoint[];
}

interface WebUsbInterface {
  interfaceNumber: number;
  alternate: WebUsbAlternateInterface;
}

interface WebUsbConfiguration {
  configurationValue: number;
  interfaces: WebUsbInterface[];
}

export interface WebUsbDevice {
  vendorId: number;
  productId: number;
  productName?: string;
  manufacturerName?: string;
  serialNumber?: string;
  opened: boolean;
  configuration: WebUsbConfiguration | null;
  open(): Promise<void>;
  close(): Promise<void>;
  selectConfiguration(configurationValue: number): Promise<void>;
  claimInterface(interfaceNumber: number): Promise<void>;
  releaseInterface(interfaceNumber: number): Promise<void>;
  transferIn(endpointNumber: number, length: number): Promise<{ data?: DataView; status: string }>;
  transferOut(endpointNumber: number, data: BufferSource): Promise<{ bytesWritten: number; status: string }>;
}

interface WebUsbNavigator {
  usb?: {
    requestDevice(options: {
      filters: Array<{ classCode?: number; subclassCode?: number; protocolCode?: number }>;
    }): Promise<WebUsbDevice>;
    getDevices(): Promise<WebUsbDevice[]>;
  };
}

const A_CNXN = 0x4e584e43;
const A_OPEN = 0x4e45504f;
const A_OKAY = 0x59414b4f;
const A_CLSE = 0x45534c43;
const A_WRTE = 0x45545257;
const A_AUTH = 0x48545541;

const ADB_VERSION = 0x01000000;
const ADB_MAXDATA = 256 * 1024;
const AUTH_TOKEN = 1;
const AUTH_SIGNATURE = 2;
const AUTH_RSAPUBLICKEY = 3;

const SHA1_DIGEST_INFO_PREFIX = new Uint8Array([
  0x30, 0x21, 0x30, 0x09, 0x06, 0x05, 0x2b, 0x0e, 0x03, 0x02, 0x1a, 0x05, 0x00, 0x04, 0x14,
]);

const RSA_STORAGE_KEY = 'carpanel_webusb_rsa_jwk_v1';

interface StoredRsaKey {
  n: string;
  d: string;
  e: string;
}

function base64UrlToBigInt(b64u: string): bigint {
  const b64 = b64u.replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
  const bin = atob(padded);
  let hex = '';
  for (let i = 0; i < bin.length; i++) {
    hex += bin.charCodeAt(i).toString(16).padStart(2, '0');
  }
  return BigInt('0x' + (hex || '0'));
}

function modPow(base: bigint, exp: bigint, mod: bigint): bigint {
  let result = 1n;
  let b = base % mod;
  let e = exp;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % mod;
    e >>= 1n;
    b = (b * b) % mod;
  }
  return result;
}

function modInverse(a: bigint, m: bigint): bigint {
  let m0 = m;
  let y = 0n;
  let x = 1n;
  let aa = ((a % m) + m) % m;
  if (m === 1n) return 0n;
  while (aa > 1n) {
    const q = aa / m;
    let t = m;
    m = aa % m;
    aa = t;
    t = y;
    y = x - q * y;
    x = t;
  }
  if (x < 0n) x += m0;
  return x;
}

function uint8ToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function encodeAndroidRsaPublicKey(n: bigint, label: string): Uint8Array {
  const numWords = 64;
  const r32 = 1n << 32n;
  const n0 = n & (r32 - 1n);
  const n0inv = (r32 - modInverse(n0, r32)) & (r32 - 1n);
  const r = 1n << 2048n;
  const rr = (r * r) % n;

  const buf = new ArrayBuffer(4 + 4 + numWords * 4 + numWords * 4 + 4);
  const view = new DataView(buf);
  let offset = 0;

  view.setUint32(offset, numWords, true);
  offset += 4;
  view.setUint32(offset, Number(n0inv), true);
  offset += 4;

  let tempN = n;
  for (let i = 0; i < numWords; i++) {
    view.setUint32(offset, Number(tempN & 0xffffffffn), true);
    offset += 4;
    tempN >>= 32n;
  }

  let tempRR = rr;
  for (let i = 0; i < numWords; i++) {
    view.setUint32(offset, Number(tempRR & 0xffffffffn), true);
    offset += 4;
    tempRR >>= 32n;
  }

  view.setUint32(offset, 65537, true);
  const b64 = uint8ToBase64(new Uint8Array(buf));
  return new TextEncoder().encode(`${b64} ${label}\0`);
}

async function getOrCreateBrowserRsaKey(): Promise<{ n: bigint; d: bigint; pubKeyBytes: Uint8Array }> {
  let stored: StoredRsaKey | null = null;
  try {
    const raw = localStorage.getItem(RSA_STORAGE_KEY);
    if (raw) stored = JSON.parse(raw) as StoredRsaKey;
  } catch {
    stored = null;
  }

  if (!stored) {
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
    const jwk = await crypto.subtle.exportKey('jwk', keyPair.privateKey);
    stored = { n: jwk.n!, d: jwk.d!, e: jwk.e! };
    try {
      localStorage.setItem(RSA_STORAGE_KEY, JSON.stringify(stored));
    } catch {
      // Ignore storage quota errors
    }
  }

  const n = base64UrlToBigInt(stored.n);
  const d = base64UrlToBigInt(stored.d);
  const pubKeyBytes = encodeAndroidRsaPublicKey(n, 'carpanel-bridge@webusb');
  return { n, d, pubKeyBytes };
}

function signAdbToken(token: Uint8Array, n: bigint, d: bigint): Uint8Array {
  const keyBytes = 256;
  const digestInfo = new Uint8Array(SHA1_DIGEST_INFO_PREFIX.length + token.length);
  digestInfo.set(SHA1_DIGEST_INFO_PREFIX, 0);
  digestInfo.set(token, SHA1_DIGEST_INFO_PREFIX.length);

  const psLen = keyBytes - 3 - digestInfo.length;
  const padded = new Uint8Array(keyBytes);
  padded[0] = 0x00;
  padded[1] = 0x01;
  padded.fill(0xff, 2, 2 + psLen);
  padded[2 + psLen] = 0x00;
  padded.set(digestInfo, 3 + psLen);

  let hex = '';
  for (let i = 0; i < padded.length; i++) {
    hex += padded[i].toString(16).padStart(2, '0');
  }
  const m = BigInt('0x' + hex);
  const s = modPow(m, d, n);
  const sigHex = s.toString(16).padStart(keyBytes * 2, '0');
  const out = new Uint8Array(keyBytes);
  for (let i = 0; i < keyBytes; i++) {
    out[i] = parseInt(sigHex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function isWebUsbSupported(): boolean {
  const nav = navigator as unknown as WebUsbNavigator;
  return typeof navigator !== 'undefined' && Boolean(nav.usb);
}

interface AdbUsbPacket {
  command: number;
  arg0: number;
  arg1: number;
  data: Uint8Array;
}

export class WebUsbAdbClient {
  private device: WebUsbDevice;
  private interfaceNumber = 0;
  private endpointIn = 0;
  private endpointOut = 0;
  private nextLocalId = 1;
  private ioQueue: Promise<unknown> = Promise.resolve();
  public banner = '';

  constructor(device: WebUsbDevice) {
    this.device = device;
  }

  static async requestAndConnect(onAwaitingAuth?: () => void): Promise<WebUsbAdbClient> {
    const nav = navigator as unknown as WebUsbNavigator;
    if (!nav.usb) {
      throw new Error('WebUSB is not supported in this browser. Use Chrome, Edge, or Opera over HTTPS/localhost.');
    }

    const device = await nav.usb.requestDevice({
      filters: [{ classCode: 0xff, subclassCode: 0x42, protocolCode: 0x01 }],
    });

    const client = new WebUsbAdbClient(device);
    await client.connect(onAwaitingAuth);
    return client;
  }

  private async sendPacket(command: number, arg0: number, arg1: number, payload?: Uint8Array | string): Promise<void> {
    const data =
      typeof payload === 'string'
        ? new TextEncoder().encode(payload)
        : (payload ?? new Uint8Array(0));

    let checksum = 0;
    for (let i = 0; i < data.length; i++) {
      checksum = (checksum + data[i]) >>> 0;
    }

    const header = new ArrayBuffer(24);
    const view = new DataView(header);
    view.setUint32(0, command >>> 0, true);
    view.setUint32(4, arg0 >>> 0, true);
    view.setUint32(8, arg1 >>> 0, true);
    view.setUint32(12, data.length >>> 0, true);
    view.setUint32(16, checksum >>> 0, true);
    view.setUint32(20, (~command) >>> 0, true);

    await this.device.transferOut(this.endpointOut, header);
    if (data.length > 0) {
      await this.device.transferOut(this.endpointOut, data as BufferSource);
    }
  }

  private async readExact(length: number): Promise<Uint8Array> {
    const out = new Uint8Array(length);
    let offset = 0;
    while (offset < length) {
      const res = await this.device.transferIn(this.endpointIn, length - offset);
      if (!res.data || res.data.byteLength === 0) {
        throw new Error('USB ADB device disconnected during transfer');
      }
      const chunk = new Uint8Array(res.data.buffer, res.data.byteOffset, res.data.byteLength);
      out.set(chunk, offset);
      offset += chunk.length;
    }
    return out;
  }

  private async readPacket(): Promise<AdbUsbPacket> {
    const headerBytes = await this.readExact(24);
    const view = new DataView(headerBytes.buffer, headerBytes.byteOffset, headerBytes.byteLength);
    const command = view.getUint32(0, true);
    const arg0 = view.getUint32(4, true);
    const arg1 = view.getUint32(8, true);
    const dataLen = view.getUint32(12, true);
    const data = dataLen > 0 ? await this.readExact(dataLen) : new Uint8Array(0);
    return { command, arg0, arg1, data };
  }

  async connect(onAwaitingAuth?: () => void): Promise<string> {
    if (!this.device.opened) {
      await this.device.open();
    }
    if (!this.device.configuration) {
      await this.device.selectConfiguration(1);
    }

    const adbIface = this.device.configuration?.interfaces.find(
      (i) =>
        i.alternate.interfaceClass === 0xff &&
        i.alternate.interfaceSubclass === 0x42 &&
        i.alternate.interfaceProtocol === 0x01,
    );

    if (!adbIface) {
      throw new Error('Selected USB device does not expose an ADB debugging interface.');
    }

    this.interfaceNumber = adbIface.interfaceNumber;
    const epIn = adbIface.alternate.endpoints.find((e) => e.direction === 'in');
    const epOut = adbIface.alternate.endpoints.find((e) => e.direction === 'out');
    if (!epIn || !epOut) {
      throw new Error('ADB USB endpoints not found.');
    }

    this.endpointIn = epIn.endpointNumber;
    this.endpointOut = epOut.endpointNumber;
    await this.device.claimInterface(this.interfaceNumber);

    await this.sendPacket(A_CNXN, ADB_VERSION, ADB_MAXDATA, 'host::carpanel-bridge\0');

    const rsa = await getOrCreateBrowserRsaKey();
    let sentPubKey = false;

    while (true) {
      const pkt = await this.readPacket();
      if (pkt.command === A_CNXN) {
        this.banner = new TextDecoder().decode(pkt.data).replace(/\0+$/, '');
        return this.banner;
      }
      if (pkt.command === A_AUTH && pkt.arg0 === AUTH_TOKEN) {
        if (!sentPubKey) {
          const sig = signAdbToken(pkt.data, rsa.n, rsa.d);
          await this.sendPacket(A_AUTH, AUTH_SIGNATURE, 0, sig);
          sentPubKey = true;
        } else {
          if (onAwaitingAuth) onAwaitingAuth();
          await this.sendPacket(A_AUTH, AUTH_RSAPUBLICKEY, 0, rsa.pubKeyBytes);
        }
      }
    }
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.ioQueue.then(task, task);
    this.ioQueue = next.catch(() => undefined);
    return next;
  }

  async shell(command: string): Promise<string> {
    return this.enqueue(async () => {
      const localId = this.nextLocalId++;
      await this.sendPacket(A_OPEN, localId, 0, `shell:${command}\0`);

      let remoteId = 0;
      const chunks: Uint8Array[] = [];

      while (true) {
        const pkt = await this.readPacket();
        if (pkt.command === A_OKAY && pkt.arg1 === localId) {
          remoteId = pkt.arg0;
        } else if (pkt.command === A_WRTE && pkt.arg1 === localId) {
          chunks.push(pkt.data);
          await this.sendPacket(A_OKAY, localId, remoteId || pkt.arg0);
        } else if (pkt.command === A_CLSE && pkt.arg1 === localId) {
          await this.sendPacket(A_CLSE, localId, remoteId || pkt.arg0);
          break;
        }
      }

      const total = chunks.reduce((acc, c) => acc + c.length, 0);
      const merged = new Uint8Array(total);
      let off = 0;
      for (const c of chunks) {
        merged.set(c, off);
        off += c.length;
      }
      return new TextDecoder().decode(merged);
    });
  }

  async pushFile(remotePath: string, bytes: Uint8Array, onProgress?: (pct: number) => void): Promise<void> {
    return this.enqueue(async () => {
      const localId = this.nextLocalId++;
      await this.sendPacket(A_OPEN, localId, 0, 'sync:\0');

      let remoteId = 0;
      while (true) {
        const pkt = await this.readPacket();
        if (pkt.command === A_OKAY && pkt.arg1 === localId) {
          remoteId = pkt.arg0;
          break;
        }
        if (pkt.command === A_CLSE && pkt.arg1 === localId) {
          throw new Error('Car unit rejected ADB sync channel');
        }
      }

      const writeSync = async (buf: Uint8Array) => {
        const chunkSize = 64 * 1024;
        for (let off = 0; off < buf.length; off += chunkSize) {
          const slice = buf.subarray(off, Math.min(buf.length, off + chunkSize));
          await this.sendPacket(A_WRTE, localId, remoteId, slice);
          while (true) {
            const ack = await this.readPacket();
            if (ack.command === A_OKAY && ack.arg1 === localId) break;
            if (ack.command === A_CLSE && ack.arg1 === localId) {
              throw new Error('ADB sync closed unexpectedly during USB transfer');
            }
          }
        }
      };

      const spec = new TextEncoder().encode(`${remotePath},33188`);
      const sendHdr = new Uint8Array(8 + spec.length);
      sendHdr.set([0x53, 0x45, 0x4e, 0x44], 0); // SEND
      new DataView(sendHdr.buffer).setUint32(4, spec.length, true);
      sendHdr.set(spec, 8);
      await writeSync(sendHdr);

      const syncChunk = 64 * 1024;
      let sent = 0;
      while (sent < bytes.length) {
        const slice = bytes.subarray(sent, Math.min(bytes.length, sent + syncChunk));
        const dataHdr = new Uint8Array(8 + slice.length);
        dataHdr.set([0x44, 0x41, 0x54, 0x41], 0); // DATA
        new DataView(dataHdr.buffer).setUint32(4, slice.length, true);
        dataHdr.set(slice, 8);
        await writeSync(dataHdr);
        sent += slice.length;
        if (onProgress) onProgress(Math.round((sent / bytes.length) * 100));
      }

      const doneHdr = new Uint8Array(8);
      doneHdr.set([0x44, 0x4f, 0x4e, 0x45], 0); // DONE
      new DataView(doneHdr.buffer).setUint32(4, Math.floor(Date.now() / 1000), true);
      await writeSync(doneHdr);

      const resp = await this.readPacket();
      if (resp.command === A_WRTE && resp.arg1 === localId) {
        await this.sendPacket(A_OKAY, localId, remoteId);
        const tag = new TextDecoder().decode(resp.data.subarray(0, 4));
        if (tag === 'FAIL') {
          const msg = new TextDecoder().decode(resp.data.subarray(8));
          throw new Error(`USB ADB sync failed: ${msg}`);
        }
      }

      await this.sendPacket(A_CLSE, localId, remoteId);
      await this.readPacket().catch(() => undefined);
    });
  }

  async disconnect(): Promise<void> {
    try {
      await this.device.releaseInterface(this.interfaceNumber);
    } catch {
      // Ignore release errors
    }
    try {
      await this.device.close();
    } catch {
      // Ignore close errors
    }
  }
}
