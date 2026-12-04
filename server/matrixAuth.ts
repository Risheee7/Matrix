import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';

export interface MatrixAccountRecord {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  username: string;
  passwordSalt: string;
  passwordHash: string;
  createdAt: string;
}

export interface MatrixPublicUser {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  username: string;
  createdAt: string;
}

export interface UserStats {
  appsInstalled: number;
  apksConverted: number;
  geminiQueries: number;
  carSessions: number;
  installedPackages: string[];
}

export interface PhoneAccountRecord {
  id: string;
  phoneNumber: string;
  displayName: string;
  pinSalt: string;
  pinHash: string;
  createdAt: string;
}

export interface OperatorProfile {
  id: string;
  displayName: string;
  username: string;
  provider: 'matrix' | 'google' | 'phone';
  description: string;
  carRig?: string;
  qrToken: string;
  stats: UserStats;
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

export interface AuthenticatedCaller {
  id: string;
  provider: 'matrix' | 'google' | 'phone';
  displayName: string;
  username?: string;
}

const DATA_DIR = path.resolve(process.cwd(), '.carpanel-data');
const ACCOUNTS_FILE = path.resolve(DATA_DIR, 'matrix_accounts.json');
const PHONE_ACCOUNTS_FILE = path.resolve(DATA_DIR, 'phone_accounts.json');
const PROFILES_FILE = path.resolve(DATA_DIR, 'operator_profiles.json');

if (
  !ACCOUNTS_FILE.startsWith(DATA_DIR + path.sep) ||
  !PHONE_ACCOUNTS_FILE.startsWith(DATA_DIR + path.sep) ||
  !PROFILES_FILE.startsWith(DATA_DIR + path.sep)
) {
  throw new Error('Invalid account storage path');
}

const TOKEN_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

let firebaseProjectId = '';
let firebaseOAuthClientId = '';
try {
  const cfg = JSON.parse(
    readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8'),
  ) as { projectId?: string; oAuthClientId?: string };
  firebaseProjectId = cfg.projectId || '';
  firebaseOAuthClientId = cfg.oAuthClientId || '';
} catch {
  firebaseProjectId = '';
  firebaseOAuthClientId = '';
}

let cachedGoogleCerts: { certs: Record<string, string>; expiresAt: number } | null = null;
let cachedOAuthJwks: { keys: Array<{ kid?: string; kty?: string; n?: string; e?: string }>; expiresAt: number } | null = null;

async function getGooglePublicCerts(): Promise<Record<string, string>> {
  if (cachedGoogleCerts && Date.now() < cachedGoogleCerts.expiresAt) {
    return cachedGoogleCerts.certs;
  }
  const resp = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com',
  );
  if (!resp.ok) throw new Error('Unable to fetch Firebase verification certificates');
  const certs = (await resp.json()) as Record<string, string>;
  cachedGoogleCerts = { certs, expiresAt: Date.now() + 3600 * 1000 };
  return certs;
}

async function getGoogleOAuthJwks(): Promise<Array<{ kid?: string; kty?: string; n?: string; e?: string }>> {
  if (cachedOAuthJwks && Date.now() < cachedOAuthJwks.expiresAt) {
    return cachedOAuthJwks.keys;
  }
  const resp = await fetch('https://www.googleapis.com/oauth2/v3/certs');
  if (!resp.ok) throw new Error('Unable to fetch Google OAuth certificates');
  const data = (await resp.json()) as { keys?: Array<{ kid?: string; kty?: string; n?: string; e?: string }> };
  const keys = Array.isArray(data.keys) ? data.keys : [];
  cachedOAuthJwks = { keys, expiresAt: Date.now() + 3600 * 1000 };
  return keys;
}

async function ensureAccounts(): Promise<MatrixAccountRecord[]> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  try {
    const raw = await fs.readFile(ACCOUNTS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as MatrixAccountRecord[]) : [];
  } catch {
    return [];
  }
}

async function saveAccounts(accounts: MatrixAccountRecord[]): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(ACCOUNTS_FILE, JSON.stringify(accounts, null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });
}

async function ensurePhoneAccounts(): Promise<PhoneAccountRecord[]> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  try {
    const raw = await fs.readFile(PHONE_ACCOUNTS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PhoneAccountRecord[]) : [];
  } catch {
    return [];
  }
}

async function savePhoneAccounts(accounts: PhoneAccountRecord[]): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(PHONE_ACCOUNTS_FILE, JSON.stringify(accounts, null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });
}

async function ensureProfiles(): Promise<OperatorProfile[]> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  try {
    const raw = await fs.readFile(PROFILES_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OperatorProfile[]) : [];
  } catch {
    return [];
  }
}

async function saveProfiles(profiles: OperatorProfile[]): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(PROFILES_FILE, JSON.stringify(profiles, null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });
}

function hashPassword(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

function toPublicUser(rec: MatrixAccountRecord): MatrixPublicUser {
  return {
    id: rec.id,
    firstName: rec.firstName,
    lastName: rec.lastName,
    email: rec.email,
    username: rec.username,
    createdAt: rec.createdAt,
  };
}

function toPublicProfile(p: OperatorProfile): PublicOperatorProfile {
  return {
    id: p.id,
    displayName: p.displayName,
    username: p.username,
    provider: p.provider,
    description: p.description,
    carRig: p.carRig || '',
    qrToken: p.qrToken,
    stats: {
      appsInstalled: p.stats.appsInstalled,
      apksConverted: p.stats.apksConverted,
      geminiQueries: p.stats.geminiQueries,
      carSessions: p.stats.carSessions,
    },
    createdAt: p.createdAt,
  };
}

function makeQrToken(id: string, username: string): string {
  return `CARPANEL_FRIEND:${id}:${username}`;
}

async function upsertOperatorProfile(input: {
  id: string;
  displayName: string;
  username: string;
  provider: 'matrix' | 'google' | 'phone';
  description?: string;
}): Promise<OperatorProfile> {
  const profiles = await ensureProfiles();
  const idx = profiles.findIndex((p) => p.id === input.id);
  if (idx >= 0) {
    return profiles[idx];
  }

  let candidateUsername = input.username.replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 28) || 'driver';
  if (profiles.some((p) => p.username.toLowerCase() === candidateUsername.toLowerCase())) {
    candidateUsername = `${candidateUsername}_${input.id.slice(-4)}`;
  }

  const created: OperatorProfile = {
    id: input.id,
    displayName: input.displayName.slice(0, 80) || candidateUsername,
    username: candidateUsername,
    provider: input.provider,
    description:
      input.description ||
      'Cruising the Matrix with a custom Android car head unit.',
    qrToken: makeQrToken(input.id, candidateUsername),
    stats: {
      appsInstalled: 0,
      apksConverted: 0,
      geminiQueries: 0,
      carSessions: 0,
      installedPackages: [],
    },
    friends: [],
    createdAt: new Date().toISOString(),
  };

  profiles.push(created);
  await saveProfiles(profiles);
  return created;
}

export function issueGenericBearerToken(caller: {
  id: string;
  provider: 'matrix' | 'google' | 'phone';
  displayName: string;
  username?: string;
}): string {
  const payload = Buffer.from(
    JSON.stringify({
      sub: caller.id,
      provider: caller.provider,
      displayName: caller.displayName,
      username: caller.username || '',
      exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
    }),
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function issueMatrixBearerToken(user: MatrixPublicUser): string {
  return issueGenericBearerToken({
    id: user.id,
    provider: 'matrix',
    displayName: [user.firstName, user.lastName].filter(Boolean).join(' ') || user.username,
    username: user.username,
  });
}

export async function verifyMatrixBearerToken(token: string): Promise<MatrixPublicUser | null> {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      sub?: string;
      exp?: number;
    };
    if (!decoded.sub || !decoded.exp || Date.now() > decoded.exp) return null;
    const accounts = await ensureAccounts();
    const found = accounts.find((acc) => acc.id === decoded.sub);
    return found ? toPublicUser(found) : null;
  } catch {
    return null;
  }
}

async function verifyLocalBearerCaller(token: string): Promise<AuthenticatedCaller | null> {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      sub?: string;
      provider?: 'matrix' | 'google' | 'phone';
      displayName?: string;
      username?: string;
      exp?: number;
    };
    if (!decoded.sub || !decoded.exp || Date.now() > decoded.exp) return null;
    if (decoded.provider === 'matrix' || decoded.sub.startsWith('mtx_')) {
      const accounts = await ensureAccounts();
      const found = accounts.find((acc) => acc.id === decoded.sub);
      if (!found) return null;
      return {
        id: found.id,
        provider: 'matrix',
        displayName: [found.firstName, found.lastName].filter(Boolean).join(' ') || found.username,
        username: found.username,
      };
    }
    if (decoded.provider === 'phone' || decoded.provider === 'google') {
      return {
        id: decoded.sub,
        provider: decoded.provider,
        displayName: decoded.displayName || 'Matrix Driver',
        username: decoded.username || undefined,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export async function verifyFirebaseIdToken(token: string): Promise<AuthenticatedCaller | null> {
  if (!firebaseProjectId) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  try {
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')) as {
      kid?: string;
      alg?: string;
    };
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
      sub?: string;
      aud?: string;
      iss?: string;
      exp?: number;
      name?: string;
      email?: string;
      phone_number?: string;
      firebase?: { sign_in_provider?: string };
    };

    if (!header.kid || header.alg !== 'RS256') return null;
    if (payload.aud !== firebaseProjectId) return null;
    if (payload.iss !== `https://securetoken.google.com/${firebaseProjectId}`) return null;
    if (!payload.sub || !payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;

    const certs = await getGooglePublicCerts();
    const cert = certs[header.kid];
    if (!cert) return null;

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${parts[0]}.${parts[1]}`);
    const valid = verifier.verify(cert, Buffer.from(parts[2], 'base64url'));
    if (!valid) return null;

    const provider =
      payload.firebase?.sign_in_provider === 'phone' ? 'phone' : 'google';
    const displayName =
      payload.name ||
      (payload.email ? payload.email.split('@')[0] : '') ||
      payload.phone_number ||
      'Matrix Driver';

    return {
      id: payload.sub,
      provider,
      displayName,
    };
  } catch {
    return null;
  }
}

export async function verifyAnyAuthHeader(authHeader: string | undefined): Promise<AuthenticatedCaller | null> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  if (!token) return null;

  const localCaller = await verifyLocalBearerCaller(token);
  if (localCaller) return localCaller;

  return verifyFirebaseIdToken(token);
}

export async function verifyGoogleGisCredential(idToken: unknown): Promise<{
  uid: string;
  displayName: string;
  email: string;
  token: string;
  profile: OperatorProfile;
}> {
  if (typeof idToken !== 'string' || !idToken.trim()) {
    throw new Error('Google credential token is missing.');
  }
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('Malformed Google ID token.');

  let header: { kid?: string; alg?: string };
  let payload: {
    sub?: string;
    aud?: string;
    iss?: string;
    exp?: number;
    email?: string;
    name?: string;
  };
  try {
    header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')) as typeof header;
    payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as typeof payload;
  } catch {
    throw new Error('Malformed Google ID token.');
  }

  if (!header.kid || header.alg !== 'RS256') {
    throw new Error('Unsupported Google token signature algorithm.');
  }
  if (!firebaseOAuthClientId || payload.aud !== firebaseOAuthClientId) {
    throw new Error('Google token audience does not match this app.');
  }
  if (payload.iss !== 'https://accounts.google.com' && payload.iss !== 'accounts.google.com') {
    throw new Error('Untrusted Google token issuer.');
  }
  if (!payload.sub || !payload.exp || payload.exp < Math.floor(Date.now() / 1000)) {
    throw new Error('Google sign-in token expired.');
  }

  const keys = await getGoogleOAuthJwks();
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    throw new Error('Matching Google public key not found.');
  }

  const pubKey = crypto.createPublicKey({ key: jwk as crypto.JsonWebKey, format: 'jwk' });
  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${parts[0]}.${parts[1]}`);
  const ok = verifier.verify(pubKey, Buffer.from(parts[2], 'base64url'));
  if (!ok) {
    throw new Error('Google token signature verification failed.');
  }

  const uid = `goo_${payload.sub.slice(0, 18)}`;
  const displayName = payload.name || (payload.email ? payload.email.split('@')[0] : 'Google Driver');
  const suggestedUsername =
    (payload.email ? payload.email.split('@')[0] : 'google_driver')
      .toLowerCase()
      .replace(/[^a-z0-9_.-]/g, '')
      .slice(0, 18) || 'google_driver';

  const profile = await upsertOperatorProfile({
    id: uid,
    displayName,
    username: `${suggestedUsername}_${uid.slice(-4)}`,
    provider: 'google',
  });

  const token = issueGenericBearerToken({
    id: uid,
    provider: 'google',
    displayName: profile.displayName,
    username: profile.username,
  });

  return {
    uid,
    displayName: profile.displayName,
    email: payload.email || '',
    token,
    profile,
  };
}

export async function verifyGoogleAccessToken(accessToken: unknown): Promise<{
  uid: string;
  displayName: string;
  email: string;
  token: string;
  profile: OperatorProfile;
}> {
  if (typeof accessToken !== 'string' || !accessToken.trim()) {
    throw new Error('Google access token is missing.');
  }
  const cleanToken = accessToken.trim();

  const infoRes = await fetch(
    `https://www.googleapis.com/oauth2/v3/tokeninfo?access_token=${encodeURIComponent(cleanToken)}`,
  );
  if (!infoRes.ok) {
    throw new Error('Invalid or expired Google access token.');
  }
  const tokenInfo = (await infoRes.json()) as { aud?: string; azp?: string; sub?: string };
  const audienceMatches =
    Boolean(firebaseOAuthClientId) &&
    (tokenInfo.aud === firebaseOAuthClientId || tokenInfo.azp === firebaseOAuthClientId);
  if (!audienceMatches) {
    throw new Error('Google token client ID does not match this app.');
  }

  const userRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: { Authorization: `Bearer ${cleanToken}` },
  });
  if (!userRes.ok) {
    throw new Error('Failed to load Google profile info.');
  }
  const userInfo = (await userRes.json()) as {
    sub?: string;
    email?: string;
    name?: string;
  };
  if (!userInfo.sub) {
    throw new Error('Google user identifier is missing.');
  }

  const uid = `goo_${userInfo.sub.slice(0, 18)}`;
  const displayName = userInfo.name || (userInfo.email ? userInfo.email.split('@')[0] : 'Google Driver');
  const suggestedUsername =
    (userInfo.email ? userInfo.email.split('@')[0] : 'google_driver')
      .toLowerCase()
      .replace(/[^a-z0-9_.-]/g, '')
      .slice(0, 18) || 'google_driver';

  const profile = await upsertOperatorProfile({
    id: uid,
    displayName,
    username: `${suggestedUsername}_${uid.slice(-4)}`,
    provider: 'google',
  });

  const token = issueGenericBearerToken({
    id: uid,
    provider: 'google',
    displayName: profile.displayName,
    username: profile.username,
  });

  return {
    uid,
    displayName: profile.displayName,
    email: userInfo.email || '',
    token,
    profile,
  };
}

interface PhoneOtpChallenge {
  id: string;
  phoneNumber: string;
  displayName: string;
  pinHash: string;
  pinSalt: string;
  otpHash: string;
  attemptsLeft: number;
  expiresAt: number;
  isNewAccount: boolean;
}

const phoneChallenges = new Map<string, PhoneOtpChallenge>();

function isSafeWebhookUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function startMatrixPhoneOtp(input: {
  phoneNumber: unknown;
  driverPin: unknown;
  displayName?: unknown;
}): Promise<{
  challengeId: string;
  isNewAccount: boolean;
  deliveryMode: 'sms_webhook' | 'matrix_pager';
  pagerCode?: string;
  expiresInSeconds: number;
}> {
  const phone = typeof input.phoneNumber === 'string' ? input.phoneNumber.trim() : '';
  const pin = typeof input.driverPin === 'string' ? input.driverPin : '';
  const displayName = typeof input.displayName === 'string' ? input.displayName.trim() : '';

  if (!/^\+\d{7,15}$/.test(phone)) {
    throw new Error('Enter phone number in international format (e.g. +15551234567).');
  }
  if (pin.length < 4 || pin.length > 64) {
    throw new Error('Driver PIN must be at least 4 characters.');
  }

  const accounts = await ensurePhoneAccounts();
  const existing = accounts.find((a) => a.phoneNumber === phone);

  if (existing) {
    const candidateHash = hashPassword(pin, existing.pinSalt);
    const a = Buffer.from(candidateHash, 'hex');
    const b = Buffer.from(existing.pinHash, 'hex');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      throw new Error('Incorrect Driver PIN for this phone number.');
    }
  }

  const otp = String(crypto.randomInt(100000, 999999));
  const challengeId = `ch_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const otpSalt = crypto.randomBytes(12).toString('hex');
  const pinSalt = existing ? existing.pinSalt : crypto.randomBytes(16).toString('hex');
  const pinHash = existing ? existing.pinHash : hashPassword(pin, pinSalt);

  // Prune expired challenges
  const now = Date.now();
  for (const [k, v] of phoneChallenges.entries()) {
    if (v.expiresAt < now) phoneChallenges.delete(k);
  }

  phoneChallenges.set(challengeId, {
    id: challengeId,
    phoneNumber: phone,
    displayName: existing?.displayName || displayName || `Driver ${phone.slice(-4)}`,
    pinSalt,
    pinHash,
    otpHash: hashPassword(otp, otpSalt),
    attemptsLeft: 5,
    expiresAt: now + 5 * 60 * 1000,
    isNewAccount: !existing,
  });
  // Store otpSalt attached cleanly via separate map or combined string:
  phoneChallenges.get(challengeId)!.otpHash = `${otpSalt}:${hashPassword(otp, otpSalt)}`;

  const webhook = (process.env.SMS_WEBHOOK_URL || '').trim();
  if (webhook && isSafeWebhookUrl(webhook)) {
    const hookRes = await fetch(webhook, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        to: phone,
        message: `CarPanel Matrix SMS Code: ${otp} (expires in 5 minutes)`,
      }),
    });
    if (!hookRes.ok) {
      throw new Error('External SMS gateway failed to dispatch verification code.');
    }
    return {
      challengeId,
      isNewAccount: !existing,
      deliveryMode: 'sms_webhook',
      expiresInSeconds: 300,
    };
  }

  return {
    challengeId,
    isNewAccount: !existing,
    deliveryMode: 'matrix_pager',
    pagerCode: otp,
    expiresInSeconds: 300,
  };
}

export async function verifyMatrixPhoneOtp(input: {
  challengeId: unknown;
  code: unknown;
}): Promise<{
  uid: string;
  phoneNumber: string;
  displayName: string;
  token: string;
  profile: OperatorProfile;
}> {
  const challengeId = typeof input.challengeId === 'string' ? input.challengeId.trim() : '';
  const code = typeof input.code === 'string' ? input.code.trim() : '';

  const challenge = phoneChallenges.get(challengeId);
  if (!challenge) {
    throw new Error('SMS challenge expired or not found. Request a new code.');
  }
  if (Date.now() > challenge.expiresAt) {
    phoneChallenges.delete(challengeId);
    throw new Error('SMS code expired. Request a new code.');
  }
  if (challenge.attemptsLeft <= 0) {
    phoneChallenges.delete(challengeId);
    throw new Error('Too many failed OTP attempts. Request a new code.');
  }

  const [otpSalt, expectedHex] = challenge.otpHash.split(':');
  const candidateHex = hashPassword(code, otpSalt);
  const a = Buffer.from(candidateHex, 'hex');
  const b = Buffer.from(expectedHex, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    challenge.attemptsLeft -= 1;
    throw new Error(`Invalid SMS code (${challenge.attemptsLeft} attempt(s) left).`);
  }

  phoneChallenges.delete(challengeId);

  const accounts = await ensurePhoneAccounts();
  let record = accounts.find((a) => a.phoneNumber === challenge.phoneNumber);
  if (!record) {
    record = {
      id: `phn_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      phoneNumber: challenge.phoneNumber,
      displayName: challenge.displayName,
      pinSalt: challenge.pinSalt,
      pinHash: challenge.pinHash,
      createdAt: new Date().toISOString(),
    };
    accounts.push(record);
    await savePhoneAccounts(accounts);
  }

  const profile = await upsertOperatorProfile({
    id: record.id,
    displayName: record.displayName,
    username: `driver_${record.phoneNumber.slice(-4)}_${record.id.slice(-3)}`,
    provider: 'phone',
  });

  const token = issueGenericBearerToken({
    id: record.id,
    provider: 'phone',
    displayName: profile.displayName,
    username: profile.username,
  });

  return {
    uid: record.id,
    phoneNumber: record.phoneNumber,
    displayName: profile.displayName,
    token,
    profile,
  };
}

export async function createMatrixAccount(input: {
  firstName: unknown;
  lastName?: unknown;
  email: unknown;
  username: unknown;
  password: unknown;
}): Promise<{ user: MatrixPublicUser; token: string; profile: OperatorProfile }> {
  const firstName = typeof input.firstName === 'string' ? input.firstName.trim() : '';
  const lastName = typeof input.lastName === 'string' ? input.lastName.trim() : '';
  const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
  const username = typeof input.username === 'string' ? input.username.trim() : '';
  const password = typeof input.password === 'string' ? input.password : '';

  if (firstName.length < 1 || firstName.length > 50) {
    throw new Error('First name is required (1–50 characters).');
  }
  if (lastName.length > 50) {
    throw new Error('Last name must be 50 characters or fewer.');
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 160) {
    throw new Error('Please enter a valid email address.');
  }
  if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(username)) {
    throw new Error('Username must be 3–32 characters (letters, numbers, _, ., -).');
  }
  if (password.length < 6 || password.length > 128) {
    throw new Error('Password must be at least 6 characters (spaces and uppercase/lowercase are preserved).');
  }

  const accounts = await ensureAccounts();
  if (accounts.some((a) => a.email.toLowerCase() === email)) {
    throw new Error('An account with this email address already exists.');
  }
  if (accounts.some((a) => a.username.toLowerCase() === username.toLowerCase())) {
    throw new Error('This Matrix username is already taken.');
  }

  const salt = crypto.randomBytes(16).toString('hex');
  const record: MatrixAccountRecord = {
    id: `mtx_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
    firstName,
    lastName,
    email,
    username,
    passwordSalt: salt,
    passwordHash: hashPassword(password, salt),
    createdAt: new Date().toISOString(),
  };

  accounts.push(record);
  await saveAccounts(accounts);

  const user = toPublicUser(record);
  const fullName = [record.firstName, record.lastName].filter(Boolean).join(' ');
  const profile = await upsertOperatorProfile({
    id: record.id,
    displayName: fullName || record.username,
    username: record.username,
    provider: 'matrix',
  });

  return { user, token: issueMatrixBearerToken(user), profile };
}

export async function signInMatrixAccount(input: {
  identifier: unknown;
  password: unknown;
}): Promise<{ user: MatrixPublicUser; token: string; profile: OperatorProfile }> {
  const identifier = typeof input.identifier === 'string' ? input.identifier.trim() : '';
  const password = typeof input.password === 'string' ? input.password : '';

  if (!identifier || !password) {
    throw new Error('Username/Email and password are required.');
  }

  const accounts = await ensureAccounts();
  const norm = identifier.toLowerCase();
  const found = accounts.find(
    (a) => a.username.toLowerCase() === norm || a.email.toLowerCase() === norm,
  );

  if (!found) {
    throw new Error('Invalid Matrix credentials.');
  }

  const candidateHash = hashPassword(password, found.passwordSalt);
  const a = Buffer.from(candidateHash, 'hex');
  const b = Buffer.from(found.passwordHash, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new Error('Invalid Matrix credentials.');
  }

  const user = toPublicUser(found);
  const fullName = [found.firstName, found.lastName].filter(Boolean).join(' ');
  const profile = await upsertOperatorProfile({
    id: found.id,
    displayName: fullName || found.username,
    username: found.username,
    provider: 'matrix',
  });

  return { user, token: issueMatrixBearerToken(user), profile };
}

export async function changeMatrixPassword(input: {
  userId: string;
  currentPassword: unknown;
  newPassword: unknown;
}): Promise<void> {
  const currentPassword = typeof input.currentPassword === 'string' ? input.currentPassword : '';
  const newPassword = typeof input.newPassword === 'string' ? input.newPassword : '';

  if (!currentPassword) {
    throw new Error('Current password is required.');
  }
  if (newPassword.length < 6 || newPassword.length > 128) {
    throw new Error('New password must be at least 6 characters (spaces and uppercase/lowercase are preserved).');
  }

  const accounts = await ensureAccounts();
  const idx = accounts.findIndex((a) => a.id === input.userId);
  if (idx < 0) {
    throw new Error('Password change is only available for MATRIX Accounts.');
  }

  const found = accounts[idx];
  const candidateHash = hashPassword(currentPassword, found.passwordSalt);
  const a = Buffer.from(candidateHash, 'hex');
  const b = Buffer.from(found.passwordHash, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new Error('Current password is incorrect (remember: spaces & case matter!).');
  }

  const newSalt = crypto.randomBytes(16).toString('hex');
  accounts[idx] = {
    ...found,
    passwordSalt: newSalt,
    passwordHash: hashPassword(newPassword, newSalt),
  };
  await saveAccounts(accounts);
}

export async function syncCallerProfile(caller: AuthenticatedCaller): Promise<OperatorProfile> {
  const suggestedUsername =
    caller.username ||
    `${caller.displayName.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 14) || 'driver'}_${caller.id.slice(-4)}`;
  return upsertOperatorProfile({
    id: caller.id,
    displayName: caller.displayName,
    username: suggestedUsername,
    provider: caller.provider,
  });
}

export async function listPublicProfiles(query?: string): Promise<PublicOperatorProfile[]> {
  // Backfill any existing matrix accounts that don't yet have an operator profile
  const accounts = await ensureAccounts();
  const profiles = await ensureProfiles();
  let changed = false;
  for (const acc of accounts) {
    if (!profiles.some((p) => p.id === acc.id)) {
      const fullName = [acc.firstName, acc.lastName].filter(Boolean).join(' ');
      profiles.push({
        id: acc.id,
        displayName: fullName || acc.username,
        username: acc.username,
        provider: 'matrix',
        description: 'Cruising the Matrix with a custom Android car head unit.',
        qrToken: makeQrToken(acc.id, acc.username),
        stats: {
          appsInstalled: 0,
          apksConverted: 0,
          geminiQueries: 0,
          carSessions: 0,
          installedPackages: [],
        },
        friends: [],
        createdAt: acc.createdAt,
      });
      changed = true;
    }
  }
  if (changed) await saveProfiles(profiles);

  const q = (query || '').trim().toLowerCase();
  const filtered = q
    ? profiles.filter(
        (p) =>
          p.displayName.toLowerCase().includes(q) ||
          p.username.toLowerCase().includes(q),
      )
    : profiles;

  return filtered.map(toPublicProfile);
}

export async function updateOperatorProfile(
  userId: string,
  patch: { displayName?: unknown; username?: unknown; description?: unknown; carRig?: unknown },
): Promise<OperatorProfile> {
  const profiles = await ensureProfiles();
  const idx = profiles.findIndex((p) => p.id === userId);
  if (idx < 0) throw new Error('Profile not found.');

  const current = profiles[idx];
  let nextDisplayName = current.displayName;
  let nextUsername = current.username;
  let nextDescription = current.description;
  let nextCarRig = current.carRig || '';

  if (typeof patch.displayName === 'string') {
    const cleaned = patch.displayName.trim();
    if (cleaned.length < 1 || cleaned.length > 80) {
      throw new Error('Display name must be 1–80 characters.');
    }
    nextDisplayName = cleaned;
  }

  if (typeof patch.username === 'string') {
    const cleaned = patch.username.trim();
    if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(cleaned)) {
      throw new Error('Username must be 3–32 characters (letters, numbers, _, ., -).');
    }
    const conflict = profiles.some(
      (p) => p.id !== userId && p.username.toLowerCase() === cleaned.toLowerCase(),
    );
    if (conflict) throw new Error('That username is already claimed by another operator.');
    nextUsername = cleaned;
  }

  if (typeof patch.description === 'string') {
    if (patch.description.length > 280) {
      throw new Error('Description must be 280 characters or fewer.');
    }
    nextDescription = patch.description.trim();
  }

  if (typeof patch.carRig === 'string') {
    if (patch.carRig.length > 80) {
      throw new Error('Car rig badge must be 80 characters or fewer.');
    }
    nextCarRig = patch.carRig.trim();
  }

  profiles[idx] = {
    ...current,
    displayName: nextDisplayName,
    username: nextUsername,
    description: nextDescription,
    carRig: nextCarRig,
    qrToken: makeQrToken(current.id, nextUsername),
  };
  await saveProfiles(profiles);
  return profiles[idx];
}

export async function recordProfileStat(
  userId: string,
  event: {
    type: 'app_installed' | 'apk_converted' | 'gemini_query' | 'car_session' | 'clear_installed_apps';
    packageName?: string;
  },
): Promise<OperatorProfile> {
  const profiles = await ensureProfiles();
  const idx = profiles.findIndex((p) => p.id === userId);
  if (idx < 0) throw new Error('Profile not found.');

  const stats = { ...profiles[idx].stats };
  if (event.type === 'app_installed') {
    stats.appsInstalled += 1;
    if (event.packageName && !stats.installedPackages.includes(event.packageName)) {
      stats.installedPackages = [event.packageName, ...stats.installedPackages].slice(0, 100);
    }
  } else if (event.type === 'apk_converted') {
    stats.apksConverted += 1;
  } else if (event.type === 'gemini_query') {
    stats.geminiQueries += 1;
  } else if (event.type === 'car_session') {
    stats.carSessions += 1;
  } else if (event.type === 'clear_installed_apps') {
    stats.installedPackages = [];
  }

  profiles[idx] = { ...profiles[idx], stats };
  await saveProfiles(profiles);
  return profiles[idx];
}

export async function addFriendToProfile(
  userId: string,
  targetIdentifier: string,
): Promise<{ profile: OperatorProfile; addedFriend: PublicOperatorProfile }> {
  const profiles = await ensureProfiles();
  const meIdx = profiles.findIndex((p) => p.id === userId);
  if (meIdx < 0) throw new Error('Your operator profile was not found.');

  const raw = targetIdentifier.trim();
  let targetProfile: OperatorProfile | undefined;

  if (raw.startsWith('CARPANEL_FRIEND:')) {
    const parts = raw.split(':');
    const targetId = parts[1];
    const targetUsername = parts[2];
    targetProfile = profiles.find(
      (p) => p.id === targetId || (targetUsername && p.username.toLowerCase() === targetUsername.toLowerCase()),
    );
  } else {
    const clean = raw.replace(/^@/, '').toLowerCase();
    targetProfile = profiles.find(
      (p) => p.id.toLowerCase() === clean || p.username.toLowerCase() === clean,
    );
  }

  if (!targetProfile) {
    throw new Error('No operator profile matched that QR code or username.');
  }
  if (targetProfile.id === userId) {
    throw new Error('You are already friends with yourself in this reality.');
  }

  if (!profiles[meIdx].friends.includes(targetProfile.id)) {
    profiles[meIdx] = {
      ...profiles[meIdx],
      friends: [...profiles[meIdx].friends, targetProfile.id],
    };
    await saveProfiles(profiles);
  }

  return {
    profile: profiles[meIdx],
    addedFriend: toPublicProfile(targetProfile),
  };
}

export async function removeFriendFromProfile(userId: string, friendId: string): Promise<OperatorProfile> {
  const profiles = await ensureProfiles();
  const meIdx = profiles.findIndex((p) => p.id === userId);
  if (meIdx < 0) throw new Error('Profile not found.');

  profiles[meIdx] = {
    ...profiles[meIdx],
    friends: profiles[meIdx].friends.filter((id) => id !== friendId),
  };
  await saveProfiles(profiles);
  return profiles[meIdx];
}
