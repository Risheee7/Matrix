import net from 'node:net';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const execFileAsync = promisify(execFile);

// ADB Wire Protocol Constants
const A_SYNC = 0x434e5953;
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

// SHA-1 DigestInfo DER prefix for PKCS#1 v1.5 ADB token signing
const SHA1_DIGEST_INFO_PREFIX = Buffer.from([
  0x30, 0x21, 0x30, 0x09, 0x06, 0x05, 0x2b, 0x0e, 0x03, 0x02, 0x1a, 0x05, 0x00, 0x04, 0x14,
]);

export interface AdbPacket {
  command: number;
  arg0: number;
  arg1: number;
  data: Buffer;
}

interface RsaKeyMaterial {
  n: bigint;
  d: bigint;
  e: bigint;
  androidPubKeyBase64: string;
}

let cachedRsaKey: RsaKeyMaterial | null = null;

function base64UrlToBigInt(b64u: string): bigint {
  const b64 = b64u.replace(/-/g, '+').replace(/_/g, '/');
  const buf = Buffer.from(b64, 'base64');
  return BigInt('0x' + buf.toString('hex'));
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

function encodeAndroidRsaPublicKey(n: bigint, label: string): string {
  const numWords = 64; // 2048-bit key = 64 x 32-bit words
  const r32 = 1n << 32n;
  const n0 = n & (r32 - 1n);
  const n0inv = (r32 - modInverse(n0, r32)) & (r32 - 1n);

  const r = 1n << 2048n;
  const rr = (r * r) % n;

  const buf = Buffer.alloc(4 + 4 + numWords * 4 + numWords * 4 + 4);
  let offset = 0;

  buf.writeUInt32LE(numWords, offset);
  offset += 4;
  buf.writeUInt32LE(Number(n0inv), offset);
  offset += 4;

  let tempN = n;
  for (let i = 0; i < numWords; i++) {
    buf.writeUInt32LE(Number(tempN & 0xffffffffn), offset);
    offset += 4;
    tempN >>= 32n;
  }

  let tempRR = rr;
  for (let i = 0; i < numWords; i++) {
    buf.writeUInt32LE(Number(tempRR & 0xffffffffn), offset);
    offset += 4;
    tempRR >>= 32n;
  }

  buf.writeUInt32LE(65537, offset);

  return `${buf.toString('base64')} ${label}\0`;
}

function getOrCreateRsaKey(): RsaKeyMaterial {
  if (cachedRsaKey) return cachedRsaKey;
  const { privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicExponent: 65537,
  });
  const jwk = privateKey.export({ format: 'jwk' }) as { n: string; d: string; e: string };
  const n = base64UrlToBigInt(jwk.n);
  const d = base64UrlToBigInt(jwk.d);
  const e = base64UrlToBigInt(jwk.e);
  const androidPubKeyBase64 = encodeAndroidRsaPublicKey(n, 'carpanel-bridge@host');
  cachedRsaKey = { n, d, e, androidPubKeyBase64 };
  return cachedRsaKey;
}

function signAdbToken(token: Buffer, key: RsaKeyMaterial): Buffer {
  // PKCS#1 v1.5 padding for 256-byte (2048-bit) RSA modulus
  const keyBytes = 256;
  const digestInfo = Buffer.concat([SHA1_DIGEST_INFO_PREFIX, token]);
  const psLen = keyBytes - 3 - digestInfo.length;
  const padded = Buffer.alloc(keyBytes);
  padded[0] = 0x00;
  padded[1] = 0x01;
  padded.fill(0xff, 2, 2 + psLen);
  padded[2 + psLen] = 0x00;
  digestInfo.copy(padded, 3 + psLen);

  const m = BigInt('0x' + padded.toString('hex'));
  const s = modPow(m, key.d, key.n);
  const hex = s.toString(16).padStart(keyBytes * 2, '0');
  return Buffer.from(hex, 'hex');
}

function buildAdbPacket(command: number, arg0: number, arg1: number, data?: Buffer | string): Buffer {
  const payload = typeof data === 'string' ? Buffer.from(data, 'utf8') : (data ?? Buffer.alloc(0));
  const header = Buffer.alloc(24);
  let checksum = 0;
  for (let i = 0; i < payload.length; i++) {
    checksum = (checksum + payload[i]) >>> 0;
  }
  header.writeUInt32LE(command >>> 0, 0);
  header.writeUInt32LE(arg0 >>> 0, 4);
  header.writeUInt32LE(arg1 >>> 0, 8);
  header.writeUInt32LE(payload.length >>> 0, 12);
  header.writeUInt32LE(checksum >>> 0, 16);
  header.writeUInt32LE((~command) >>> 0, 20);
  return payload.length > 0 ? Buffer.concat([header, payload]) : header;
}

export async function hasNativeAdb(): Promise<boolean> {
  try {
    await execFileAsync('adb', ['version'], { timeout: 2500 });
    return true;
  } catch {
    return false;
  }
}

export async function nativeAdbPair(hostPort: string, code: string): Promise<string> {
  const { stdout, stderr } = await execFileAsync('adb', ['pair', hostPort, code], { timeout: 12000 });
  return (stdout + '\n' + stderr).trim();
}

export async function nativeAdbConnect(hostPort: string): Promise<string> {
  const { stdout, stderr } = await execFileAsync('adb', ['connect', hostPort], { timeout: 8000 });
  return (stdout + '\n' + stderr).trim();
}

export async function nativeAdbShell(target: string, cmd: string): Promise<string> {
  const { stdout } = await execFileAsync('adb', ['-s', target, 'shell', cmd], {
    timeout: 10000,
    maxBuffer: 4 * 1024 * 1024,
  });
  return stdout;
}

export async function nativeAdbInstall(
  target: string,
  apkBuffers: Array<{ name: string; buffer: Buffer }>,
  flags: { replace?: boolean; downgrade?: boolean; grantPermissions?: boolean },
): Promise<string> {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'carpanel-adb-'));
  try {
    const filePaths: string[] = [];
    for (const item of apkBuffers) {
      const safeName = path.basename(item.name).replace(/[^a-zA-Z0-9._-]/g, '_');
      const fullPath = path.join(tmpDir, safeName.endsWith('.apk') ? safeName : `${safeName}.apk`);
      await fs.writeFile(fullPath, item.buffer);
      filePaths.push(fullPath);
    }

    const args = ['-s', target, filePaths.length > 1 ? 'install-multiple' : 'install'];
    if (flags.replace) args.push('-r');
    if (flags.downgrade) args.push('-d');
    if (flags.grantPermissions) args.push('-g');
    args.push(...filePaths);

    const { stdout, stderr } = await execFileAsync('adb', args, { timeout: 120000 });
    return (stdout + '\n' + stderr).trim();
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export class PureNodeAdbTcpClient {
  private host: string;
  private port: number;
  private socket: net.Socket | null = null;
  private rxBuffer: Buffer = Buffer.alloc(0);
  private packetWaiters: Array<(pkt: AdbPacket) => void> = [];
  private nextLocalId = 1;
  public banner = '';

  constructor(host: string, port: number) {
    this.host = host;
    this.port = port;
  }

  private onData(chunk: Buffer) {
    this.rxBuffer = Buffer.concat([this.rxBuffer, chunk]);
    while (this.rxBuffer.length >= 24) {
      const dataLen = this.rxBuffer.readUInt32LE(12);
      if (this.rxBuffer.length < 24 + dataLen) break;

      const command = this.rxBuffer.readUInt32LE(0);
      const arg0 = this.rxBuffer.readUInt32LE(4);
      const arg1 = this.rxBuffer.readUInt32LE(8);
      const data = this.rxBuffer.subarray(24, 24 + dataLen);
      this.rxBuffer = this.rxBuffer.subarray(24 + dataLen);

      const waiter = this.packetWaiters.shift();
      if (waiter) {
        waiter({ command, arg0, arg1, data });
      }
    }
  }

  private nextPacket(timeoutMs = 8000): Promise<AdbPacket> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.packetWaiters.indexOf(handler);
        if (idx >= 0) this.packetWaiters.splice(idx, 1);
        reject(new Error('ADB TCP packet timeout'));
      }, timeoutMs);

      const handler = (pkt: AdbPacket) => {
        clearTimeout(timer);
        resolve(pkt);
      };
      this.packetWaiters.push(handler);
    });
  }

  async connect(timeoutMs = 6000): Promise<string> {
    return new Promise((resolve, reject) => {
      const sock = net.createConnection({ host: this.host, port: this.port });
      this.socket = sock;
      const timer = setTimeout(() => {
        sock.destroy();
        reject(new Error(`Timed out connecting to ${this.host}:${this.port}`));
      }, timeoutMs);

      sock.on('data', (chunk) => this.onData(chunk));
      sock.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });

      sock.once('connect', async () => {
        try {
          sock.write(buildAdbPacket(A_CNXN, ADB_VERSION, ADB_MAXDATA, 'host::carpanel-bridge\0'));
          const key = getOrCreateRsaKey();
          let sentPubKey = false;

          while (true) {
            const pkt = await this.nextPacket(timeoutMs);
            if (pkt.command === A_CNXN) {
              clearTimeout(timer);
              this.banner = pkt.data.toString('utf8').replace(/\0+$/, '');
              resolve(this.banner);
              return;
            }
            if (pkt.command === A_AUTH && pkt.arg0 === AUTH_TOKEN) {
              if (!sentPubKey) {
                const sig = signAdbToken(pkt.data, key);
                sock.write(buildAdbPacket(A_AUTH, AUTH_SIGNATURE, 0, sig));
                sentPubKey = true;
              } else {
                sock.write(buildAdbPacket(A_AUTH, AUTH_RSAPUBLICKEY, 0, key.androidPubKeyBase64));
              }
            }
          }
        } catch (err) {
          clearTimeout(timer);
          sock.destroy();
          reject(err);
        }
      });
    });
  }

  async shell(command: string, timeoutMs = 10000): Promise<string> {
    if (!this.socket || this.socket.destroyed) {
      throw new Error('ADB TCP socket is not connected');
    }
    const localId = this.nextLocalId++;
    this.socket.write(buildAdbPacket(A_OPEN, localId, 0, `shell:${command}\0`));

    let remoteId = 0;
    const chunks: Buffer[] = [];

    while (true) {
      const pkt = await this.nextPacket(timeoutMs);
      if (pkt.command === A_OKAY && pkt.arg1 === localId) {
        remoteId = pkt.arg0;
      } else if (pkt.command === A_WRTE && pkt.arg1 === localId) {
        chunks.push(pkt.data);
        this.socket.write(buildAdbPacket(A_OKAY, localId, remoteId || pkt.arg0));
      } else if (pkt.command === A_CLSE && pkt.arg1 === localId) {
        this.socket.write(buildAdbPacket(A_CLSE, localId, remoteId || pkt.arg0));
        break;
      }
    }

    return Buffer.concat(chunks).toString('utf8');
  }

  async pushFile(remotePath: string, fileData: Buffer, onProgress?: (pct: number) => void): Promise<void> {
    if (!this.socket || this.socket.destroyed) {
      throw new Error('ADB TCP socket is not connected');
    }
    const localId = this.nextLocalId++;
    this.socket.write(buildAdbPacket(A_OPEN, localId, 0, 'sync:\0'));

    let remoteId = 0;
    while (true) {
      const pkt = await this.nextPacket(8000);
      if (pkt.command === A_OKAY && pkt.arg1 === localId) {
        remoteId = pkt.arg0;
        break;
      }
      if (pkt.command === A_CLSE && pkt.arg1 === localId) {
        throw new Error('Device rejected ADB sync channel');
      }
    }

    const writeStream = async (buf: Buffer) => {
      const chunkSize = 64 * 1024;
      for (let off = 0; off < buf.length; off += chunkSize) {
        const slice = buf.subarray(off, Math.min(buf.length, off + chunkSize));
        this.socket!.write(buildAdbPacket(A_WRTE, localId, remoteId, slice));
        while (true) {
          const ack = await this.nextPacket(15000);
          if (ack.command === A_OKAY && ack.arg1 === localId) break;
          if (ack.command === A_CLSE && ack.arg1 === localId) {
            throw new Error('ADB sync closed unexpectedly during transfer');
          }
        }
      }
    };

    // SEND command: "SEND" + uint32le(len) + "<remotePath>,0644"
    const spec = Buffer.from(`${remotePath},33188`, 'utf8'); // 0100644 octal = 33188
    const sendHdr = Buffer.alloc(8 + spec.length);
    sendHdr.write('SEND', 0, 'ascii');
    sendHdr.writeUInt32LE(spec.length, 4);
    spec.copy(sendHdr, 8);
    await writeStream(sendHdr);

    const maxSyncChunk = 64 * 1024;
    let sent = 0;
    while (sent < fileData.length) {
      const slice = fileData.subarray(sent, Math.min(fileData.length, sent + maxSyncChunk));
      const dataHdr = Buffer.alloc(8 + slice.length);
      dataHdr.write('DATA', 0, 'ascii');
      dataHdr.writeUInt32LE(slice.length, 4);
      slice.copy(dataHdr, 8);
      await writeStream(dataHdr);
      sent += slice.length;
      if (onProgress) onProgress(Math.round((sent / fileData.length) * 100));
    }

    // DONE command: "DONE" + uint32le(mtime)
    const doneHdr = Buffer.alloc(8);
    doneHdr.write('DONE', 0, 'ascii');
    doneHdr.writeUInt32LE(Math.floor(Date.now() / 1000), 4);
    await writeStream(doneHdr);

    // Wait for OKAY/FAIL from sync daemon
    const resp = await this.nextPacket(15000);
    if (resp.command === A_WRTE && resp.arg1 === localId) {
      this.socket.write(buildAdbPacket(A_OKAY, localId, remoteId));
      const tag = resp.data.subarray(0, 4).toString('ascii');
      if (tag === 'FAIL') {
        const msg = resp.data.subarray(8).toString('utf8');
        throw new Error(`ADB sync failed: ${msg}`);
      }
    }

    this.socket.write(buildAdbPacket(A_CLSE, localId, remoteId));
    const closePkt = await this.nextPacket(3000).catch(() => null);
    void closePkt;
  }

  disconnect() {
    if (this.socket && !this.socket.destroyed) {
      this.socket.destroy();
    }
    this.socket = null;
  }
}

void A_SYNC;
