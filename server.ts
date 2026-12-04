import 'dotenv/config';
import express from 'express';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, Type } from '@google/genai';
import {
  PureNodeAdbTcpClient,
  hasNativeAdb,
  nativeAdbConnect,
  nativeAdbInstall,
  nativeAdbPair,
  nativeAdbShell,
} from './server/adbTcpClient.ts';
import {
  addFriendToProfile,
  changeMatrixPassword,
  createMatrixAccount,
  listPublicProfiles,
  recordProfileStat,
  removeFriendFromProfile,
  signInMatrixAccount,
  startMatrixPhoneOtp,
  syncCallerProfile,
  updateOperatorProfile,
  verifyAnyAuthHeader,
  verifyGoogleAccessToken,
  verifyGoogleGisCredential,
  verifyMatrixBearerToken,
  verifyMatrixPhoneOtp,
} from './server/matrixAuth.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = 3000;

app.use(express.json({ limit: '160mb' }));

interface WirelessSession {
  target: string;
  mode: 'native' | 'tcp';
  banner: string;
  client?: PureNodeAdbTcpClient;
}

const sessions = new Map<string, WirelessSession>();

function validateTarget(target: unknown): { host: string; port: number; normalized: string } {
  if (typeof target !== 'string' || !target.trim()) {
    throw new Error('Target IP:Port is required');
  }
  const trimmed = target.trim();
  const match = trimmed.match(/^([a-zA-Z0-9.-]+)(?::(\d{1,5}))?$/);
  if (!match) {
    throw new Error('Invalid host or IP:Port format');
  }
  const host = match[1];
  const port = match[2] ? Number(match[2]) : 5555;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Port must be between 1 and 65535');
  }
  return { host, port, normalized: `${host}:${port}` };
}

async function runShellOnSession(session: WirelessSession, command: string): Promise<string> {
  if (session.mode === 'native') {
    return nativeAdbShell(session.target, command);
  }
  if (!session.client) {
    throw new Error('TCP ADB client is disconnected');
  }
  return session.client.shell(command);
}

app.get('/api/health', async (_req, res) => {
  const nativeAvailable = await hasNativeAdb();
  res.json({ ok: true, nativeAdb: nativeAvailable });
});

app.post('/api/adb/pair', async (req, res) => {
  try {
    const { target, pairingCode } = req.body ?? {};
    const parsed = validateTarget(target);
    if (typeof pairingCode !== 'string' || !/^\d{6}$/.test(pairingCode.trim())) {
      res.status(400).json({ error: 'A 6-digit Android Wireless Debugging pairing code is required.' });
      return;
    }
    const nativeAvailable = await hasNativeAdb();
    if (!nativeAvailable) {
      res.status(400).json({
        error:
          'Android 11+ TLS pairing requires the local `adb` binary in PATH. Enable standard TCP/IP ADB on port 5555 on your car panel, or run this app locally with Android Platform Tools installed.',
      });
      return;
    }
    const output = await nativeAdbPair(parsed.normalized, pairingCode.trim());
    res.json({ ok: true, output });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Wireless pairing failed' });
  }
});

app.post('/api/adb/connect', async (req, res) => {
  try {
    const { target } = req.body ?? {};
    const parsed = validateTarget(target);

    // Tear down any existing session for this target
    const prev = sessions.get(parsed.normalized);
    if (prev?.client) prev.client.disconnect();

    const nativeAvailable = await hasNativeAdb();
    if (nativeAvailable) {
      const output = await nativeAdbConnect(parsed.normalized);
      if (/connected to|already connected/i.test(output)) {
        const banner = await nativeAdbShell(parsed.normalized, 'getprop ro.product.model').catch(() => 'Android Head Unit');
        sessions.set(parsed.normalized, {
          target: parsed.normalized,
          mode: 'native',
          banner: banner.trim(),
        });
        res.json({ ok: true, target: parsed.normalized, mode: 'native', banner: banner.trim(), message: output });
        return;
      }
    }

    const tcpClient = new PureNodeAdbTcpClient(parsed.host, parsed.port);
    const banner = await tcpClient.connect(6500);
    sessions.set(parsed.normalized, {
      target: parsed.normalized,
      mode: 'tcp',
      banner,
      client: tcpClient,
    });
    res.json({ ok: true, target: parsed.normalized, mode: 'tcp', banner });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Connection failed';
    res.status(502).json({
      error: `${msg}. Verify your computer and car panel are on the same Wi-Fi/hotspot and ADB over TCP (port 5555) is enabled.`,
    });
  }
});

app.post('/api/adb/disconnect', (req, res) => {
  try {
    const { target } = req.body ?? {};
    const parsed = validateTarget(target);
    const session = sessions.get(parsed.normalized);
    if (session?.client) session.client.disconnect();
    sessions.delete(parsed.normalized);
    res.json({ ok: true });
  } catch {
    res.json({ ok: true });
  }
});

app.post('/api/adb/shell', async (req, res) => {
  try {
    const { target, command } = req.body ?? {};
    const parsed = validateTarget(target);
    if (typeof command !== 'string' || !command.trim()) {
      res.status(400).json({ error: 'Shell command is required' });
      return;
    }
    const session = sessions.get(parsed.normalized);
    if (!session) {
      res.status(404).json({ error: 'No active wireless session for this car panel' });
      return;
    }
    const output = await runShellOnSession(session, command);
    res.json({ ok: true, output });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Shell command failed' });
  }
});

app.post('/api/adb/install', async (req, res) => {
  try {
    const { target, files, flags } = req.body ?? {};
    const parsed = validateTarget(target);
    const session = sessions.get(parsed.normalized);
    if (!session) {
      res.status(404).json({ error: 'No active wireless session for this car panel' });
      return;
    }
    if (!Array.isArray(files) || files.length === 0) {
      res.status(400).json({ error: 'At least one APK payload is required' });
      return;
    }

    const decodedFiles = files.map((f: { name: string; base64: string }) => ({
      name: String(f.name || 'package.apk'),
      buffer: Buffer.from(String(f.base64 || ''), 'base64'),
    }));

    const installFlags = {
      replace: flags?.replace !== false,
      downgrade: Boolean(flags?.downgrade),
      grantPermissions: Boolean(flags?.grantPermissions),
    };

    if (session.mode === 'native') {
      const output = await nativeAdbInstall(parsed.normalized, decodedFiles, installFlags);
      const success = /Success/i.test(output);
      res.status(success ? 200 : 422).json({ ok: success, output });
      return;
    }

    // Pure-Node TCP ADB install via sync + pm install
    const client = session.client!;
    const flagStr = [
      installFlags.replace ? '-r' : '',
      installFlags.downgrade ? '-d' : '',
      installFlags.grantPermissions ? '-g' : '',
    ]
      .filter(Boolean)
      .join(' ');

    if (decodedFiles.length === 1) {
      const remotePath = `/data/local/tmp/carpanel_${Date.now()}.apk`;
      await client.pushFile(remotePath, decodedFiles[0].buffer);
      const out = await client.shell(`pm install ${flagStr} "${remotePath}" && rm -f "${remotePath}"`, 90000);
      const success = /Success/i.test(out);
      res.status(success ? 200 : 422).json({ ok: success, output: out.trim() });
      return;
    }

    // Multi-APK split install session
    const totalBytes = decodedFiles.reduce((acc, f) => acc + f.buffer.length, 0);
    const createOut = await client.shell(`pm install-create ${flagStr} -S ${totalBytes}`);
    const match = createOut.match(/\[(\d+)\]/);
    if (!match) {
      res.status(500).json({ ok: false, output: `Failed to create install session: ${createOut}` });
      return;
    }
    const sessionId = match[1];
    const remotePaths: string[] = [];
    for (let i = 0; i < decodedFiles.length; i++) {
      const f = decodedFiles[i];
      const remotePath = `/data/local/tmp/carpanel_${sessionId}_${i}.apk`;
      remotePaths.push(remotePath);
      await client.pushFile(remotePath, f.buffer);
      const writeOut = await client.shell(
        `pm install-write -S ${f.buffer.length} ${sessionId} split_${i}.apk "${remotePath}"`,
        45000,
      );
      if (!/Success/i.test(writeOut)) {
        await client.shell(`pm install-abandon ${sessionId} && rm -f ${remotePaths.join(' ')}`).catch(() => undefined);
        res.status(422).json({ ok: false, output: writeOut.trim() });
        return;
      }
    }
    const commitOut = await client.shell(`pm install-commit ${sessionId} && rm -f ${remotePaths.join(' ')}`, 90000);
    const success = /Success/i.test(commitOut);
    res.status(success ? 200 : 422).json({ ok: success, output: commitOut.trim() });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Wireless APK installation failed' });
  }
});

let geminiClient: GoogleGenAI | null = null;
function getGeminiClient(): GoogleGenAI {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY is missing. Please configure it in Settings > Secrets.');
  }
  if (!geminiClient) {
    geminiClient = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return geminiClient;
}

app.post('/api/gemini/query', async (req, res) => {
  try {
    const { query, history, deviceContext, viewportContext } = req.body ?? {};
    if (typeof query !== 'string' || !query.trim()) {
      res.status(400).json({ error: 'Please enter a question, feedback, or complaint.' });
      return;
    }

    const ai = getGeminiClient();

    const safeHistory = Array.isArray(history)
      ? history
          .slice(-8)
          .map((item: { role?: string; text?: string }) => `${item.role || 'user'}: ${String(item.text || '')}`)
          .join('\n')
      : '';

    const systemInstruction = [
      'You are the witty, Matrix-themed AI operator inside CarPanel Bridge (an Android car head unit analytics, APK extension converter, and USB/Wireless ADB installer app).',
      'Personality: Helpful, sharp, slightly humorous with subtle Matrix car-hacker wit, never confusing or rude.',
      'CRITICAL RULE FOR FEEDBACK & COMPLAINTS:',
      'Listen carefully to the user. If the user expresses ANY complaint, bug, frustration, problem, feature request, criticism, or feedback (either about the app, APK conversion, car panel connection, layout, or anything else), OR if your answer addresses feedback/complaints they raised:',
      '1) Set isFeedbackOrComplaint = true.',
      '2) Respond empathetically and clearly in `answer`, acknowledging every point they raised.',
      '3) Draft a VERY DETAILED, professional, well-organized support/feedback email.',
      '4) Make `emailSubject` crystal clear, specific, and informative (e.g., "[CarPanel Bridge Feedback] <Concise Summary of Issue>").',
      '5) Make `emailBody` thorough and detailed: include an opening greeting, a bulleted breakdown of every complaint/feedback point the user mentioned, technical/device context provided, user impact, and suggested resolution or next steps. Do not include the recipient email address inside the body.',
      'If the user is ONLY asking a general technical/how-to question with no complaint or feedback, set isFeedbackOrComplaint = false and leave emailSubject and emailBody as empty strings.',
    ].join('\n');

    const promptPayload = [
      deviceContext ? `Connected Car Panel Context: ${JSON.stringify(deviceContext)}` : 'Connected Car Panel Context: None connected yet',
      viewportContext ? `Client Device & Viewport: ${JSON.stringify(viewportContext)}` : '',
      safeHistory ? `Recent Conversation:\n${safeHistory}` : '',
      `Latest User Input: ${query.trim()}`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: promptPayload,
      config: {
        systemInstruction,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            answer: {
              type: Type.STRING,
              description: 'Helpful, clear, lightly Matrix-humorous response to the user.',
            },
            isFeedbackOrComplaint: {
              type: Type.BOOLEAN,
              description: 'True if the user expressed any feedback, complaint, bug, issue, or request.',
            },
            complaintCategory: {
              type: Type.STRING,
              description: 'Short category like Bug Report, Feature Request, UX Feedback, Connection Issue, or General Query.',
            },
            emailSubject: {
              type: Type.STRING,
              description: 'Very clear, descriptive email subject line if isFeedbackOrComplaint is true; otherwise empty string.',
            },
            emailBody: {
              type: Type.STRING,
              description: 'Very detailed email body summarizing all user complaints/feedback; otherwise empty string.',
            },
          },
          required: ['answer', 'isFeedbackOrComplaint', 'complaintCategory', 'emailSubject', 'emailBody'],
        },
      },
    });

    const rawText = (response.text ?? '').trim();
    if (!rawText) {
      res.status(502).json({ error: 'Gemini returned an empty response. Please try again.' });
      return;
    }

    const parsed = JSON.parse(rawText) as {
      answer: string;
      isFeedbackOrComplaint: boolean;
      complaintCategory: string;
      emailSubject: string;
      emailBody: string;
    };

    res.json({
      ok: true,
      ...parsed,
      recipientEmail: 'sariyathavara2026@gmail.com',
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gemini query failed';
    res.status(500).json({ error: msg });
  }
});

app.get('/api/host-info', (_req, res) => {
  const interfaces = os.networkInterfaces();
  const lanUrls: string[] = [];
  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family === 'IPv4' && !entry.internal) {
        lanUrls.push(`http://${entry.address}:${PORT}`);
      }
    }
  }
  res.json({
    ok: true,
    localUrl: `http://localhost:${PORT}`,
    lanUrls,
    port: PORT,
    hostMode: 'Local Node/Express Server',
  });
});

app.post('/api/auth/matrix/signup', async (req, res) => {
  try {
    const { firstName, lastName, email, username, password } = req.body ?? {};
    const result = await createMatrixAccount({ firstName, lastName, email, username, password });
    res.status(201).json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Could not create Matrix account' });
  }
});

app.post('/api/auth/matrix/signin', async (req, res) => {
  try {
    const { identifier, password } = req.body ?? {};
    const result = await signInMatrixAccount({ identifier, password });
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(401).json({ error: err instanceof Error ? err.message : 'Invalid Matrix credentials' });
  }
});

app.get('/api/auth/matrix/me', async (req, res) => {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    res.status(401).json({ error: 'Missing Authorization Bearer token' });
    return;
  }
  const user = await verifyMatrixBearerToken(token);
  if (!user) {
    res.status(401).json({ error: 'Invalid or expired Matrix session' });
    return;
  }
  res.json({ ok: true, user });
});

app.post('/api/auth/matrix/change-password', async (req, res) => {
  try {
    const caller = await verifyAnyAuthHeader(req.headers.authorization);
    if (!caller || caller.provider !== 'matrix') {
      res.status(401).json({ error: 'Signed-in MATRIX Account required to change password.' });
      return;
    }
    const { currentPassword, newPassword } = req.body ?? {};
    await changeMatrixPassword({
      userId: caller.id,
      currentPassword,
      newPassword,
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to change password.' });
  }
});

app.post('/api/auth/google/verify', async (req, res) => {
  try {
    const { idToken, accessToken } = req.body ?? {};
    const result = accessToken
      ? await verifyGoogleAccessToken(accessToken)
      : await verifyGoogleGisCredential(idToken);
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(401).json({ error: err instanceof Error ? err.message : 'Google token verification failed.' });
  }
});

app.post('/api/auth/phone/send-otp', async (req, res) => {
  try {
    const { phoneNumber, driverPin, displayName } = req.body ?? {};
    const result = await startMatrixPhoneOtp({ phoneNumber, driverPin, displayName });
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to send SMS verification code.' });
  }
});

app.post('/api/auth/phone/verify-otp', async (req, res) => {
  try {
    const { challengeId, code } = req.body ?? {};
    const result = await verifyMatrixPhoneOtp({ challengeId, code });
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(401).json({ error: err instanceof Error ? err.message : 'SMS verification failed.' });
  }
});

app.get('/api/profiles', async (req, res) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const profiles = await listPublicProfiles(q);
    res.json({ ok: true, profiles });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load profiles.' });
  }
});

app.get('/api/profiles/me', async (req, res) => {
  try {
    const caller = await verifyAnyAuthHeader(req.headers.authorization);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const profile = await syncCallerProfile(caller);
    res.json({ ok: true, profile });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load operator profile.' });
  }
});

app.post('/api/profiles/sync', async (req, res) => {
  try {
    const caller = await verifyAnyAuthHeader(req.headers.authorization);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const profile = await syncCallerProfile(caller);
    res.json({ ok: true, profile });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to sync profile.' });
  }
});

app.patch('/api/profiles/me', async (req, res) => {
  try {
    const caller = await verifyAnyAuthHeader(req.headers.authorization);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const { displayName, username, description, carRig } = req.body ?? {};
    const profile = await updateOperatorProfile(caller.id, { displayName, username, description, carRig });
    res.json({ ok: true, profile });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Could not update profile.' });
  }
});

app.post('/api/profiles/me/stats', async (req, res) => {
  try {
    const caller = await verifyAnyAuthHeader(req.headers.authorization);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const { type, packageName } = req.body ?? {};
    const allowed = ['app_installed', 'apk_converted', 'gemini_query', 'car_session', 'clear_installed_apps'];
    if (typeof type !== 'string' || !allowed.includes(type)) {
      res.status(400).json({ error: 'Invalid stat event type' });
      return;
    }
    await syncCallerProfile(caller);
    const profile = await recordProfileStat(caller.id, {
      type: type as 'app_installed' | 'apk_converted' | 'gemini_query' | 'car_session' | 'clear_installed_apps',
      packageName: typeof packageName === 'string' ? packageName.slice(0, 180) : undefined,
    });
    res.json({ ok: true, profile });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to record stat.' });
  }
});

app.post('/api/friends/add', async (req, res) => {
  try {
    const caller = await verifyAnyAuthHeader(req.headers.authorization);
    if (!caller) {
      res.status(401).json({ error: 'Sign in first to add Matrix friends.' });
      return;
    }
    await syncCallerProfile(caller);
    const target = typeof req.body?.target === 'string' ? req.body.target : '';
    if (!target) {
      res.status(400).json({ error: 'QR token or username is required.' });
      return;
    }
    const result = await addFriendToProfile(caller.id, target);
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Could not add friend.' });
  }
});

app.delete('/api/friends/:friendId', async (req, res) => {
  try {
    const caller = await verifyAnyAuthHeader(req.headers.authorization);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const profile = await removeFriendFromProfile(caller.id, req.params.friendId);
    res.json({ ok: true, profile });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Could not remove friend.' });
  }
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`CarPanel Bridge listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
