import React, { useEffect, useRef, useState } from 'react';
import {
  ShieldCheck,
  Smartphone,
  Terminal,
  Eye,
  EyeOff,
  Wand2,
  CheckCircle2,
  AlertCircle,
  Globe,
  ArrowRight,
  Lock,
  Copy,
  Check,
  MessageSquareCode,
  Sparkles,
} from 'lucide-react';
import type { ConfirmationResult } from 'firebase/auth';
import {
  FIREBASE_PROJECT_ID,
  GOOGLE_OAUTH_CLIENT_ID,
  confirmPhoneOtp,
  isEmbeddedIframe,
  loadGoogleIdentityServices,
  requestGoogleOAuthAccessToken,
  signInFirebaseWithGoogleAccessToken,
  signInFirebaseWithGoogleIdToken,
  signInWithGooglePopup,
  startPhoneVerification,
  type GoogleAccountsNamespace,
} from '../lib/firebase';

export interface AuthenticatedSession {
  provider: 'google' | 'phone' | 'matrix';
  uid: string;
  displayName: string;
  username?: string;
  email?: string;
  phoneNumber?: string;
  bearerToken?: string;
}

interface HostInfo {
  localUrl: string;
  lanUrls: string[];
  port: number;
  hostMode: string;
}

interface AuthPortalViewProps {
  isCompact: boolean;
  onAuthenticated: (session: AuthenticatedSession) => void;
  onContinueAsGuest?: () => void;
}

type AuthProviderTab = 'matrix' | 'google' | 'phone';
type MatrixMode = 'signin' | 'signup';
type PhoneTransport = 'matrix_sms' | 'firebase_sms';

const FUNNY_PASSPHRASES = [
  'Red Pill Civic 99',
  'No Spoon Only APK',
  'Neo Drives Fast 42',
  'Matrix Car Hack 77',
];

export const AuthPortalView: React.FC<AuthPortalViewProps> = ({
  isCompact,
  onAuthenticated,
  onContinueAsGuest,
}) => {
  const [providerTab, setProviderTab] = useState<AuthProviderTab>('matrix');
  const [matrixMode, setMatrixMode] = useState<MatrixMode>('signup');
  const [hostInfo, setHostInfo] = useState<HostInfo | null>(null);

  // Matrix Sign-In fields
  const [signInIdentifier, setSignInIdentifier] = useState('');
  const [signInPassword, setSignInPassword] = useState('');

  // Matrix Create Account fields
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Google GIS button container & OAuth client
  const googleWrapperRef = useRef<HTMLDivElement | null>(null);
  const googleBtnRef = useRef<HTMLDivElement | null>(null);
  const gisAccountsRef = useRef<GoogleAccountsNamespace | null>(null);
  const [gisReady, setGisReady] = useState(false);
  const [copiedAppUrl, setCopiedAppUrl] = useState(false);
  const [popupBlockedHint, setPopupBlockedHint] = useState(false);

  // Phone Auth fields (supports instant Matrix Carrier SMS + optional Firebase SMS)
  const [phoneTransport, setPhoneTransport] = useState<PhoneTransport>('matrix_sms');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [driverPin, setDriverPin] = useState('');
  const [phoneDisplayName, setPhoneDisplayName] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [matrixChallengeId, setMatrixChallengeId] = useState<string | null>(null);
  const [pagerPreviewCode, setPagerPreviewCode] = useState<string | null>(null);
  const [phoneConfirmation, setPhoneConfirmation] = useState<ConfirmationResult | null>(null);
  const recaptchaContainerId = 'matrix-phone-recaptcha';
  const verifierCleanupRef = useRef<(() => void) | null>(null);

  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/host-info')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: HostInfo | null) => {
        if (data?.localUrl) setHostInfo(data);
      })
      .catch(() => undefined);

    return () => {
      verifierCleanupRef.current?.();
    };
  }, []);

  // Initialize Google Identity Services with responsive width fitting
  useEffect(() => {
    if (providerTab !== 'google' || !GOOGLE_OAUTH_CLIENT_ID) return;
    let cancelled = false;
    let lastRenderedWidth = 0;

    const renderResponsiveGisButton = (accounts: GoogleAccountsNamespace) => {
      if (!googleBtnRef.current || !googleWrapperRef.current) return;
      const innerWidth =
        googleBtnRef.current.clientWidth || Math.max(200, googleWrapperRef.current.clientWidth - 24);
      const clampedWidth = Math.max(200, Math.min(400, Math.floor(innerWidth)));
      if (Math.abs(clampedWidth - lastRenderedWidth) < 3) return;
      lastRenderedWidth = clampedWidth;
      googleBtnRef.current.innerHTML = '';
      accounts.id.renderButton(googleBtnRef.current, {
        theme: 'filled_black',
        size: 'large',
        text: 'continue_with',
        shape: 'rectangular',
        width: clampedWidth,
      });
    };

    let resizeObserver: ResizeObserver | null = null;

    void loadGoogleIdentityServices().then((accounts) => {
      if (cancelled || !accounts) return;
      gisAccountsRef.current = accounts;
      try {
        accounts.id.initialize({
          client_id: GOOGLE_OAUTH_CLIENT_ID,
          use_fedcm_for_prompt: true,
          callback: async (response) => {
            if (!response.credential) {
              setErrorMsg('Google sign-in returned no credential. Try again or use MATRIX Account.');
              return;
            }
            setBusy(true);
            setErrorMsg(null);
            try {
              const verifyRes = await fetch('/api/auth/google/verify', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ idToken: response.credential }),
              });
              const verifyData = (await verifyRes.json()) as {
                ok?: boolean;
                uid?: string;
                displayName?: string;
                email?: string;
                token?: string;
                profile?: { username?: string };
                error?: string;
              };
              if (!verifyRes.ok || !verifyData.uid || !verifyData.token) {
                throw new Error(verifyData.error || 'Could not verify Google credential.');
              }

              await signInFirebaseWithGoogleIdToken(response.credential);

              onAuthenticated({
                provider: 'google',
                uid: verifyData.uid,
                displayName: verifyData.displayName || 'Google Driver',
                username: verifyData.profile?.username,
                email: verifyData.email || undefined,
                bearerToken: verifyData.token,
              });
            } catch (err) {
              setErrorMsg(err instanceof Error ? err.message : 'Google sign-in verification failed.');
            } finally {
              setBusy(false);
            }
          },
        });

        renderResponsiveGisButton(accounts);
        setGisReady(true);

        if (googleWrapperRef.current && typeof ResizeObserver !== 'undefined') {
          resizeObserver = new ResizeObserver(() => {
            renderResponsiveGisButton(accounts);
          });
          resizeObserver.observe(googleWrapperRef.current);
        }
      } catch {
        setGisReady(false);
      }
    });

    return () => {
      cancelled = true;
      resizeObserver?.disconnect();
    };
  }, [providerTab, onAuthenticated]);

  const hasMinLen = password.length >= 6;
  const hasSpace = password.includes(' ');
  const hasMixedCase = /[a-z]/.test(password) && /[A-Z]/.test(password);

  const handleGeneratePassphrase = () => {
    const pick = FUNNY_PASSPHRASES[Math.floor(Math.random() * FUNNY_PASSPHRASES.length)];
    const suffix = Math.floor(10 + Math.random() * 89);
    setPassword(`${pick} ${suffix}`);
    setShowPassword(true);
  };

  const handleMatrixSignUp = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);

    if (password.length < 6) {
      setErrorMsg('Password must be at least 6 characters (spaces and uppercase/lowercase are allowed).');
      return;
    }

    setBusy(true);
    try {
      const res = await fetch('/api/auth/matrix/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          firstName,
          lastName,
          email,
          username,
          password,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        token?: string;
        user?: {
          id: string;
          firstName: string;
          lastName: string;
          email: string;
          username: string;
        };
        error?: string;
      };
      if (!res.ok || !data.user || !data.token) {
        throw new Error(data.error || 'Could not create Matrix Account.');
      }

      const fullName = [data.user.firstName, data.user.lastName].filter(Boolean).join(' ');
      onAuthenticated({
        provider: 'matrix',
        uid: data.user.id,
        displayName: fullName || data.user.username,
        username: data.user.username,
        email: data.user.email,
        bearerToken: data.token,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Signup failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleMatrixSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);
    setBusy(true);
    try {
      const res = await fetch('/api/auth/matrix/signin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: signInIdentifier,
          password: signInPassword,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        token?: string;
        user?: {
          id: string;
          firstName: string;
          lastName: string;
          email: string;
          username: string;
        };
        error?: string;
      };
      if (!res.ok || !data.user || !data.token) {
        throw new Error(data.error || 'Invalid Matrix credentials.');
      }

      const fullName = [data.user.firstName, data.user.lastName].filter(Boolean).join(' ');
      onAuthenticated({
        provider: 'matrix',
        uid: data.user.id,
        displayName: fullName || data.user.username,
        username: data.user.username,
        email: data.user.email,
        bearerToken: data.token,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleCustomGoogleSignIn = async () => {
    setErrorMsg(null);
    setInfoMsg(null);
    setPopupBlockedHint(false);
    setBusy(true);

    try {
      const accounts = gisAccountsRef.current || (await loadGoogleIdentityServices());
      if (accounts?.oauth2?.initTokenClient) {
        const accessToken = await requestGoogleOAuthAccessToken(accounts);
        const verifyRes = await fetch('/api/auth/google/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ accessToken }),
        });
        const verifyData = (await verifyRes.json()) as {
          ok?: boolean;
          uid?: string;
          displayName?: string;
          email?: string;
          token?: string;
          profile?: { username?: string };
          error?: string;
        };
        if (!verifyRes.ok || !verifyData.uid || !verifyData.token) {
          throw new Error(verifyData.error || 'Could not verify Google access token.');
        }

        await signInFirebaseWithGoogleAccessToken(accessToken);

        onAuthenticated({
          provider: 'google',
          uid: verifyData.uid,
          displayName: verifyData.displayName || 'Google Driver',
          username: verifyData.profile?.username,
          email: verifyData.email || undefined,
          bearerToken: verifyData.token,
        });
        return;
      }

      // Fallback to standard Firebase Google popup when GIS OAuth2 is unavailable
      const user = await signInWithGooglePopup();
      const idToken = await user.getIdToken().catch(() => undefined);
      onAuthenticated({
        provider: 'google',
        uid: user.uid,
        displayName: user.displayName || user.email?.split('@')[0] || 'Google Operator',
        email: user.email || undefined,
        bearerToken: idToken,
      });
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : 'Google sign-in failed.';
      if (
        rawMsg.includes('popup-blocked') ||
        rawMsg.includes('popup_blocked') ||
        rawMsg.includes('popup-closed-by-user')
      ) {
        setPopupBlockedHint(true);
        setErrorMsg(
          isEmbeddedIframe()
            ? 'Your preview frame blocked the sign-in popup. Use the embedded Google button below, or copy the direct app link to open in a browser tab.'
            : 'Popup was blocked by your browser. Allow popups for this site or try the embedded Google button below.',
        );
      } else if (rawMsg.includes('unauthorized-domain')) {
        setPopupBlockedHint(true);
        setErrorMsg(
          `Add "${window.location.hostname}" to Firebase Console → Authentication → Settings → Authorized domains, or sign in with MATRIX Account / Phone SMS.`,
        );
      } else {
        setErrorMsg(rawMsg);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleGooglePopupFallback = async () => {
    setErrorMsg(null);
    setInfoMsg(null);
    setPopupBlockedHint(false);
    setBusy(true);
    try {
      const user = await signInWithGooglePopup();
      const idToken = await user.getIdToken().catch(() => undefined);
      onAuthenticated({
        provider: 'google',
        uid: user.uid,
        displayName: user.displayName || user.email?.split('@')[0] || 'Google Operator',
        email: user.email || undefined,
        bearerToken: idToken,
      });
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : 'Google sign-in failed.';
      if (rawMsg.includes('popup-blocked') || rawMsg.includes('popup-closed-by-user')) {
        setPopupBlockedHint(true);
        setErrorMsg('Popup was blocked by the browser. Copy the direct app link below or switch to MATRIX Account / Phone SMS.');
      } else {
        setErrorMsg(rawMsg);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCopyCurrentUrl = async () => {
    await navigator.clipboard.writeText(window.location.href);
    setCopiedAppUrl(true);
    setTimeout(() => setCopiedAppUrl(false), 2000);
  };

  const handleSendPhoneOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);

    const cleaned = phoneNumber.trim();
    if (!/^\+\d{7,15}$/.test(cleaned)) {
      setErrorMsg('Enter your phone number in international format, e.g. +15551234567 or +919876543210.');
      return;
    }

    setBusy(true);
    try {
      if (phoneTransport === 'matrix_sms') {
        const res = await fetch('/api/auth/phone/send-otp', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            phoneNumber: cleaned,
            driverPin,
            displayName: phoneDisplayName,
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          challengeId?: string;
          deliveryMode?: 'sms_webhook' | 'matrix_pager';
          pagerCode?: string;
          error?: string;
        };
        if (!res.ok || !data.challengeId) {
          throw new Error(data.error || 'Could not dispatch Matrix SMS verification.');
        }
        setMatrixChallengeId(data.challengeId);
        if (data.deliveryMode === 'matrix_pager' && data.pagerCode) {
          setPagerPreviewCode(data.pagerCode);
          setInfoMsg(`Matrix SMS Pager intercepted your 6-digit code for ${cleaned}!`);
        } else {
          setPagerPreviewCode(null);
          setInfoMsg(`SMS verification code sent to ${cleaned}.`);
        }
      } else {
        verifierCleanupRef.current?.();
        const { confirmation, verifier } = await startPhoneVerification(cleaned, recaptchaContainerId);
        verifierCleanupRef.current = () => verifier.clear();
        setPhoneConfirmation(confirmation);
        setInfoMsg(`Firebase SMS verification code sent to ${cleaned}.`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to send SMS code.';
      if (msg.includes('operation-not-allowed')) {
        setErrorMsg(
          `Firebase Carrier SMS is turned off in project "${FIREBASE_PROJECT_ID}". Switch back to "Matrix Carrier SMS" above to sign in immediately with zero setup!`,
        );
      } else {
        setErrorMsg(msg);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyPhoneOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setBusy(true);
    try {
      if (phoneTransport === 'matrix_sms') {
        if (!matrixChallengeId) {
          throw new Error('Request an SMS code first.');
        }
        const res = await fetch('/api/auth/phone/verify-otp', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            challengeId: matrixChallengeId,
            code: otpCode.trim(),
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          uid?: string;
          phoneNumber?: string;
          displayName?: string;
          token?: string;
          profile?: { username?: string };
          error?: string;
        };
        if (!res.ok || !data.uid || !data.token) {
          throw new Error(data.error || 'Invalid SMS verification code.');
        }
        onAuthenticated({
          provider: 'phone',
          uid: data.uid,
          displayName: data.displayName || data.phoneNumber || 'Phone Driver',
          username: data.profile?.username,
          phoneNumber: data.phoneNumber,
          bearerToken: data.token,
        });
      } else {
        if (!phoneConfirmation) return;
        const user = await confirmPhoneOtp(phoneConfirmation, otpCode.trim());
        const idToken = await user.getIdToken().catch(() => undefined);
        onAuthenticated({
          provider: 'phone',
          uid: user.uid,
          displayName: user.phoneNumber || 'Phone Operator',
          phoneNumber: user.phoneNumber || undefined,
          bearerToken: idToken,
        });
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Invalid verification code.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`grid gap-5 items-stretch ${isCompact ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-12'}`}>
      {/* Left Identity & Local Host Info Panel */}
      <section
        className={`${
          isCompact ? '' : 'lg:col-span-5'
        } rounded-xl border border-emerald-500/30 bg-[#071309]/95 p-5 sm:p-6 flex flex-col justify-between gap-5`}
      >
        <div className="space-y-4">
          <div className="flex items-center gap-2 text-xs font-mono text-[#00FF41]">
            <Terminal className="h-4 w-4" />
            <span>MATRIX GATEWAY · LOCAL WEB HOST</span>
          </div>

          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#00FF41]">
            Wake Up, Driver.
          </h1>

          <p className="text-xs sm:text-sm text-emerald-200/85 leading-relaxed">
            Sign in with <strong className="text-[#00FF41]">Google</strong>, <strong className="text-[#00FF41]">Phone SMS</strong>, or your own <strong className="text-[#00FF41]">MATRIX Account</strong> hosted locally on your machine.
          </p>

          {/* Cool Live Password & Security Spec Box */}
          <div className="rounded-lg border border-emerald-500/25 bg-[#030804] p-4 space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-mono font-semibold text-[#00FF41]">
              <ShieldCheck className="h-4 w-4" />
              <span>MATRIX PASSWORD PROTOCOL</span>
            </div>
            <ul className="space-y-1.5 text-xs font-mono text-emerald-300/85">
              <li className="flex items-center gap-2">
                <CheckCircle2 className={`h-3.5 w-3.5 ${hasMinLen ? 'text-[#00FF41]' : 'text-emerald-600'}`} />
                <span>Minimum 6 characters</span>
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 className={`h-3.5 w-3.5 ${hasSpace ? 'text-[#00FF41]' : 'text-emerald-600'}`} />
                <span>Spaces allowed &amp; preserved</span>
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 className={`h-3.5 w-3.5 ${hasMixedCase ? 'text-[#00FF41]' : 'text-emerald-600'}`} />
                <span>Strictly case-sensitive (Aa != aa)</span>
              </li>
            </ul>
          </div>

          {/* Live Driver Badge Preview */}
          {providerTab === 'matrix' && matrixMode === 'signup' && (
            <div className="rounded-lg border border-emerald-500/20 bg-[#030804] p-3.5 text-xs font-mono">
              <div className="text-emerald-400/75">LIVE DRIVER BADGE PREVIEW</div>
              <div className="mt-1 text-sm font-semibold text-[#00FF41]">
                {[firstName.trim(), lastName.trim()].filter(Boolean).join(' ') || 'Unnamed Hacker'}
              </div>
              <div className="text-emerald-300/80">
                @{username.trim() || 'neo_driver'} · {email.trim() || 'you@matrix.local'}
              </div>
            </div>
          )}
        </div>

        {/* Local Web Host Info */}
        <div className="border-t border-emerald-500/20 pt-4 space-y-2 text-xs font-mono">
          <div className="flex items-center gap-2 text-[#00FF41]">
            <Globe className="h-3.5 w-3.5" />
            <span>{hostInfo?.hostMode || 'Local Node/Express Host'}</span>
          </div>
          <div className="text-emerald-300/80 break-all">
            Local: {hostInfo?.localUrl || 'http://localhost:3000'}
          </div>
          {hostInfo && hostInfo.lanUrls.length > 0 && (
            <div className="text-emerald-400/75 break-all">
              LAN / Phone: {hostInfo.lanUrls[0]}
            </div>
          )}

          {onContinueAsGuest && (
            <button
              type="button"
              onClick={onContinueAsGuest}
              className="matrix-btn mt-2 min-h-[40px] inline-flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-[#030804] px-3.5 py-2 text-xs font-mono font-semibold text-emerald-200 hover:text-[#00FF41]"
            >
              <span>Skip sign-in &amp; open console as Guest</span>
              <ArrowRight className="h-3.5 w-3.5 text-[#00FF41]" />
            </button>
          )}
        </div>
      </section>

      {/* Right Interactive Auth Card */}
      <section
        className={`${
          isCompact ? '' : 'lg:col-span-7'
        } rounded-xl border border-emerald-500/30 bg-[#071309]/95 p-5 sm:p-6 space-y-5`}
      >
        {/* 3 Custom Glowing Provider Tabs: MATRIX Account / Google / Phone */}
        <div className="grid grid-cols-3 gap-2 rounded-xl border border-emerald-500/30 bg-[#030804] p-1.5">
          <button
            type="button"
            onClick={() => {
              setProviderTab('matrix');
              setErrorMsg(null);
              setInfoMsg(null);
            }}
            className={`min-h-[46px] inline-flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs sm:text-sm font-bold transition-all ${
              providerTab === 'matrix'
                ? 'matrix-btn-primary bg-[#00FF41] text-[#030804]'
                : 'matrix-tab-btn bg-[#061208] text-emerald-200 hover:text-[#00FF41]'
            }`}
          >
            <Terminal className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">MATRIX Account</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setProviderTab('google');
              setErrorMsg(null);
              setInfoMsg(null);
            }}
            className={`min-h-[46px] inline-flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs sm:text-sm font-bold transition-all ${
              providerTab === 'google'
                ? 'matrix-btn-primary bg-[#00FF41] text-[#030804]'
                : 'matrix-tab-btn bg-[#061208] text-emerald-200 hover:text-[#00FF41]'
            }`}
          >
            <Globe className="h-3.5 w-3.5 shrink-0" />
            <span>Google</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setProviderTab('phone');
              setErrorMsg(null);
              setInfoMsg(null);
            }}
            className={`min-h-[46px] inline-flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs sm:text-sm font-bold transition-all ${
              providerTab === 'phone'
                ? 'matrix-btn-primary bg-[#00FF41] text-[#030804]'
                : 'matrix-tab-btn bg-[#061208] text-emerald-200 hover:text-[#00FF41]'
            }`}
          >
            <Smartphone className="h-3.5 w-3.5 shrink-0" />
            <span>Phone</span>
          </button>
        </div>

        {errorMsg && (
          <div className="flex items-start gap-2.5 rounded-lg border border-red-500/40 bg-red-950/30 p-3 text-xs text-red-300">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        {infoMsg && (
          <div className="flex items-start gap-2.5 rounded-lg border border-[#00FF41]/40 bg-emerald-950/40 p-3 text-xs text-[#00FF41]">
            <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{infoMsg}</span>
          </div>
        )}

        {/* TAB 1: CUSTOM MATRIX ACCOUNT */}
        {providerTab === 'matrix' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between border-b border-emerald-500/20 pb-3">
              <div className="flex items-center gap-2">
                <Lock className="h-4 w-4 text-[#00FF41]" />
                <h2 className="text-base font-semibold text-emerald-50">
                  {matrixMode === 'signup' ? 'Create MATRIX Account' : 'Sign In to MATRIX Account'}
                </h2>
              </div>

              <button
                type="button"
                onClick={() => {
                  setMatrixMode((m) => (m === 'signup' ? 'signin' : 'signup'));
                  setErrorMsg(null);
                  setInfoMsg(null);
                }}
                className="matrix-btn min-h-[36px] rounded-lg border border-emerald-500/40 bg-[#030804] px-3 py-1.5 text-xs font-mono font-semibold text-[#00FF41]"
              >
                {matrixMode === 'signup' ? 'Already have one? Sign In' : 'Need an account? Sign Up'}
              </button>
            </div>

            {matrixMode === 'signup' ? (
              <form onSubmit={handleMatrixSignUp} className="space-y-3.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="mtx-first" className="block text-xs font-mono text-emerald-300 mb-1">
                      First Name *
                    </label>
                    <input
                      id="mtx-first"
                      type="text"
                      required
                      value={firstName}
                      onChange={(e) => setFirstName(e.target.value)}
                      placeholder="Thomas"
                      className="min-h-[44px] w-full rounded-lg border border-emerald-500/35 bg-[#030804] px-3 py-2 text-sm text-emerald-50 placeholder:text-emerald-700 focus:outline-none focus:border-[#00FF41]"
                    />
                  </div>
                  <div>
                    <label htmlFor="mtx-last" className="block text-xs font-mono text-emerald-300 mb-1">
                      Last Name <span className="text-emerald-500">(Optional)</span>
                    </label>
                    <input
                      id="mtx-last"
                      type="text"
                      value={lastName}
                      onChange={(e) => setLastName(e.target.value)}
                      placeholder="Anderson"
                      className="min-h-[44px] w-full rounded-lg border border-emerald-500/35 bg-[#030804] px-3 py-2 text-sm text-emerald-50 placeholder:text-emerald-700 focus:outline-none focus:border-[#00FF41]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="mtx-email" className="block text-xs font-mono text-emerald-300 mb-1">
                      Email Address *
                    </label>
                    <input
                      id="mtx-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="neo@carpanel.local"
                      className="min-h-[44px] w-full rounded-lg border border-emerald-500/35 bg-[#030804] px-3 py-2 text-sm text-emerald-50 placeholder:text-emerald-700 focus:outline-none focus:border-[#00FF41]"
                    />
                  </div>
                  <div>
                    <label htmlFor="mtx-user" className="block text-xs font-mono text-emerald-300 mb-1">
                      Username *
                    </label>
                    <input
                      id="mtx-user"
                      type="text"
                      required
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="neo_driver"
                      className="min-h-[44px] w-full rounded-lg border border-emerald-500/35 bg-[#030804] px-3 py-2 text-sm font-mono text-emerald-50 placeholder:text-emerald-700 focus:outline-none focus:border-[#00FF41]"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label htmlFor="mtx-pass" className="text-xs font-mono text-emerald-300">
                      Password * (min 6 chars · spaces &amp; case-sensitive)
                    </label>
                    <button
                      type="button"
                      onClick={handleGeneratePassphrase}
                      className="matrix-btn inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-[#030804] px-2.5 py-1 text-[11px] font-mono font-semibold text-[#00FF41]"
                    >
                      <Wand2 className="h-3 w-3" />
                      Suggest Passphrase
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      id="mtx-pass"
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="e.g. Red Pill 2026"
                      className="min-h-[44px] w-full rounded-lg border border-emerald-500/35 bg-[#030804] pl-3 pr-11 py-2 text-sm font-mono text-emerald-50 placeholder:text-emerald-700 focus:outline-none focus:border-[#00FF41]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((s) => !s)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[38px] min-w-[38px] flex items-center justify-center text-emerald-400 hover:text-[#00FF41]"
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                  <div className="mt-1.5 flex items-center justify-between text-[11px] font-mono text-emerald-400/80 tabular-nums">
                    <span>Length: {password.length} / 6+</span>
                    <span>{hasSpace ? 'Includes spaces' : 'Spaces allowed'} · Case-sensitive</span>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="matrix-btn-primary min-h-[46px] w-full rounded-lg bg-[#00FF41] px-4 py-2.5 text-sm font-bold text-[#030804] disabled:opacity-50"
                >
                  {busy ? 'Creating Matrix Identity...' : 'Create MATRIX Account'}
                </button>
              </form>
            ) : (
              <form onSubmit={handleMatrixSignIn} className="space-y-4">
                <div>
                  <label htmlFor="mtx-login-id" className="block text-xs font-mono text-emerald-300 mb-1">
                    Username or Email Address
                  </label>
                  <input
                    id="mtx-login-id"
                    type="text"
                    required
                    value={signInIdentifier}
                    onChange={(e) => setSignInIdentifier(e.target.value)}
                    placeholder="neo_driver or neo@carpanel.local"
                    className="min-h-[44px] w-full rounded-lg border border-emerald-500/35 bg-[#030804] px-3 py-2 text-sm text-emerald-50 placeholder:text-emerald-700 focus:outline-none focus:border-[#00FF41]"
                  />
                </div>

                <div>
                  <label htmlFor="mtx-login-pass" className="block text-xs font-mono text-emerald-300 mb-1">
                    Password (exact case &amp; spaces)
                  </label>
                  <div className="relative">
                    <input
                      id="mtx-login-pass"
                      type={showPassword ? 'text' : 'password'}
                      required
                      value={signInPassword}
                      onChange={(e) => setSignInPassword(e.target.value)}
                      placeholder="Enter your passphrase"
                      className="min-h-[44px] w-full rounded-lg border border-emerald-500/35 bg-[#030804] pl-3 pr-11 py-2 text-sm font-mono text-emerald-50 placeholder:text-emerald-700 focus:outline-none focus:border-[#00FF41]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((s) => !s)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[38px] min-w-[38px] flex items-center justify-center text-emerald-400 hover:text-[#00FF41]"
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="matrix-btn-primary min-h-[46px] w-full rounded-lg bg-[#00FF41] px-4 py-2.5 text-sm font-bold text-[#030804] disabled:opacity-50"
                >
                  {busy ? 'Verifying Credentials...' : 'Sign In to MATRIX Account'}
                </button>
              </form>
            )}
          </div>
        )}

        {/* TAB 2: GOOGLE SIGN-IN (Full-Width Custom Matrix Button + Responsive GIS Widget) */}
        {providerTab === 'google' && (
          <div className="space-y-4 py-1">
            <div>
              <h2 className="text-base font-semibold text-[#00FF41]">
                Sign In with Google
              </h2>
              <p className="mt-1 text-xs sm:text-sm text-emerald-300/80 leading-relaxed">
                Link your Google profile in one tap to sync your Matrix Driver card, statistics, and NetLink QR code.
              </p>
            </div>

            {/* 100% Full-Width Custom Matrix-Styled Google Sign-In Button */}
            <button
              type="button"
              onClick={() => void handleCustomGoogleSignIn()}
              disabled={busy}
              className="matrix-btn-google min-h-[52px] w-full inline-flex items-center justify-between gap-3 rounded-xl px-4 sm:px-5 py-3 text-sm sm:text-base font-bold text-[#00FF41] disabled:opacity-50"
            >
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-white p-1.5 shadow-sm shrink-0">
                <svg viewBox="0 0 24 24" className="h-full w-full" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.3 0 6.08-1.09 8.11-2.96l-3.88-3.05c-1.1.74-2.51 1.18-4.23 1.18-3.25 0-6-2.19-6.98-5.14H1.01v3.14C3.05 21.22 7.21 24 12 24Z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.02 14.03a7.17 7.17 0 0 1 0-4.06V6.83H1.01a12.01 12.01 0 0 0 0 10.34l4.01-3.14Z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.75c1.79 0 3.4.62 4.67 1.83l3.5-3.5C18.07 1.19 15.3 0 12 0 7.21 0 3.05 2.78 1.01 6.83l4.01 3.14c.98-2.95 3.73-5.22 6.98-5.22Z"
                  />
                </svg>
              </span>
              <span className="truncate">{busy ? 'Linking Google Account...' : 'Sign In with Google'}</span>
              <ArrowRight className="h-4 w-4 shrink-0 text-[#00FF41]" />
            </button>

            <div className="flex items-center gap-3 text-[11px] font-mono text-emerald-400/75">
              <div className="h-px flex-1 bg-emerald-500/20" />
              <span>ALTERNATIVE UPLINKS</span>
              <div className="h-px flex-1 bg-emerald-500/20" />
            </div>

            {/* Perfectly Fitted Responsive Google Widget + Popup Fallback */}
            <div
              ref={googleWrapperRef}
              className="w-full rounded-xl border border-emerald-500/30 bg-[#030804] p-3 flex flex-col items-center justify-center gap-2.5 overflow-hidden"
            >
              <div ref={googleBtnRef} className="w-full flex items-center justify-center min-h-[42px]" />
              {!gisReady && (
                <span className="text-xs font-mono text-emerald-400/75">
                  Loading Google One-Tap widget...
                </span>
              )}
              <button
                type="button"
                onClick={() => void handleGooglePopupFallback()}
                disabled={busy}
                className="matrix-btn min-h-[42px] w-full inline-flex items-center justify-center gap-2 rounded-lg border border-emerald-500/40 bg-[#071309] px-4 py-2 text-xs font-mono font-semibold text-emerald-200 disabled:opacity-50"
              >
                {busy ? 'Opening Google Popup...' : 'Try Classic Firebase Popup'}
              </button>
            </div>

            {(popupBlockedHint || isEmbeddedIframe()) && (
              <div className="rounded-xl border border-emerald-500/25 bg-[#030804] p-3.5 space-y-2.5 text-xs text-emerald-200/85">
                <div className="font-mono text-[#00FF41]">
                  Browser blocking popups in preview mode?
                </div>
                <p>
                  Copy this URL to open directly in a full browser tab, or sign in right here using MATRIX Account or Phone SMS.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopyCurrentUrl()}
                    className="matrix-btn min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/45 bg-[#071309] px-3.5 py-1.5 text-xs font-mono font-semibold text-[#00FF41]"
                  >
                    {copiedAppUrl ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedAppUrl ? 'App URL Copied!' : 'Copy Direct App URL'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setProviderTab('matrix')}
                    className="matrix-btn min-h-[40px] rounded-lg border border-emerald-500/35 bg-[#071309] px-3.5 py-1.5 text-xs font-semibold text-emerald-200"
                  >
                    Use MATRIX Account
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 3: PHONE SIGN-IN (Working Matrix Carrier SMS + Optional Firebase SMS) */}
        {providerTab === 'phone' && (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-emerald-500/20 pb-3">
              <div className="flex items-center gap-2">
                <Smartphone className="h-4 w-4 text-[#00FF41]" />
                <h2 className="text-base font-semibold text-emerald-50">
                  Sign In with Phone (SMS Code)
                </h2>
              </div>

              <div className="flex gap-1.5 rounded-lg border border-emerald-500/25 bg-[#030804] p-1 text-[11px] font-mono">
                <button
                  type="button"
                  onClick={() => {
                    setPhoneTransport('matrix_sms');
                    setPhoneConfirmation(null);
                    setErrorMsg(null);
                  }}
                  className={`rounded-md px-2.5 py-1 transition-all ${
                    phoneTransport === 'matrix_sms'
                      ? 'matrix-btn-primary bg-[#00FF41] text-[#030804] font-bold'
                      : 'matrix-tab-btn text-emerald-300/85 hover:text-[#00FF41]'
                  }`}
                >
                  Matrix SMS
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPhoneTransport('firebase_sms');
                    setMatrixChallengeId(null);
                    setPagerPreviewCode(null);
                    setErrorMsg(null);
                  }}
                  className={`rounded-md px-2.5 py-1 transition-all ${
                    phoneTransport === 'firebase_sms'
                      ? 'matrix-btn-primary bg-[#00FF41] text-[#030804] font-bold'
                      : 'matrix-tab-btn text-emerald-300/85 hover:text-[#00FF41]'
                  }`}
                >
                  Firebase SMS
                </button>
              </div>
            </div>

            {phoneTransport === 'matrix_sms' && !matrixChallengeId && (
              <form onSubmit={handleSendPhoneOtp} className="space-y-3">
                <p className="text-xs text-emerald-300/80">
                  Works immediately without Firebase billing setup! Generates a cryptographically verified 6-digit SMS code protected by your Driver PIN.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="phone-input" className="block text-xs font-mono text-emerald-300 mb-1">
                      Phone Number * (+CountryCode)
                    </label>
                    <input
                      id="phone-input"
                      type="tel"
                      required
                      value={phoneNumber}
                      onChange={(e) => setPhoneNumber(e.target.value)}
                      placeholder="+15551234567"
                      className="min-h-[44px] w-full rounded-lg border border-emerald-500/35 bg-[#030804] px-3 py-2 text-sm font-mono text-emerald-50 placeholder:text-emerald-700 focus:outline-none focus:border-[#00FF41]"
                    />
                  </div>
                  <div>
                    <label htmlFor="phone-pin" className="block text-xs font-mono text-emerald-300 mb-1">
                      Driver PIN * (min 4 chars)
                    </label>
                    <input
                      id="phone-pin"
                      type="password"
                      required
                      minLength={4}
                      value={driverPin}
                      onChange={(e) => setDriverPin(e.target.value)}
                      placeholder="Set or enter PIN"
                      className="min-h-[44px] w-full rounded-lg border border-emerald-500/35 bg-[#030804] px-3 py-2 text-sm font-mono text-emerald-50 placeholder:text-emerald-700 focus:outline-none focus:border-[#00FF41]"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="phone-name" className="block text-xs font-mono text-emerald-300 mb-1">
                    Driver Name <span className="text-emerald-500">(Optional for new numbers)</span>
                  </label>
                  <input
                    id="phone-name"
                    type="text"
                    value={phoneDisplayName}
                    onChange={(e) => setPhoneDisplayName(e.target.value)}
                    placeholder="Trinity Driver"
                    className="min-h-[44px] w-full rounded-lg border border-emerald-500/35 bg-[#030804] px-3 py-2 text-sm text-emerald-50 placeholder:text-emerald-700 focus:outline-none focus:border-[#00FF41]"
                  />
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="matrix-btn-primary min-h-[46px] w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#00FF41] px-4 py-2.5 text-sm font-bold text-[#030804] disabled:opacity-50"
                >
                  <MessageSquareCode className="h-4 w-4" />
                  {busy ? 'Dispatching Matrix SMS...' : 'Send SMS Code'}
                </button>
              </form>
            )}

            {phoneTransport === 'firebase_sms' && !phoneConfirmation && (
              <form onSubmit={handleSendPhoneOtp} className="space-y-3">
                <p className="text-xs text-emerald-300/80">
                  Uses Google Firebase real carrier SMS (requires Phone provider enabled inside Firebase Console for <span className="font-mono text-[#00FF41]">{FIREBASE_PROJECT_ID}</span>).
                </p>
                <div>
                  <label htmlFor="fb-phone-input" className="block text-xs font-mono text-emerald-300 mb-1">
                    Phone Number (Include country code, e.g. +1...)
                  </label>
                  <input
                    id="fb-phone-input"
                    type="tel"
                    required
                    value={phoneNumber}
                    onChange={(e) => setPhoneNumber(e.target.value)}
                    placeholder="+15551234567"
                    className="min-h-[44px] w-full rounded-lg border border-emerald-500/35 bg-[#030804] px-3 py-2 text-sm font-mono text-emerald-50 placeholder:text-emerald-700 focus:outline-none focus:border-[#00FF41]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="matrix-btn-primary min-h-[46px] w-full rounded-lg bg-[#00FF41] px-4 py-2.5 text-sm font-bold text-[#030804] disabled:opacity-50"
                >
                  {busy ? 'Sending Firebase SMS...' : 'Send Firebase SMS Code'}
                </button>
              </form>
            )}

            {/* OTP Verification Step (Shared for Matrix SMS & Firebase SMS) */}
            {((phoneTransport === 'matrix_sms' && matrixChallengeId) ||
              (phoneTransport === 'firebase_sms' && phoneConfirmation)) && (
              <form onSubmit={handleVerifyPhoneOtp} className="space-y-3">
                {pagerPreviewCode && (
                  <div className="rounded-lg border border-[#00FF41]/55 bg-[#030804] p-3.5 flex items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-1.5 text-[11px] font-mono text-[#00FF41]">
                        <Sparkles className="h-3.5 w-3.5" />
                        <span>MATRIX SMS PAGER · INCOMING CODE</span>
                      </div>
                      <div className="mt-1 text-xl font-mono font-bold tracking-[0.25em] text-[#00FF41] tabular-nums">
                        {pagerPreviewCode}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setOtpCode(pagerPreviewCode)}
                      className="matrix-btn min-h-[38px] rounded-lg border border-[#00FF41]/50 bg-[#071309] px-3 py-1.5 text-xs font-mono font-semibold text-[#00FF41] shrink-0"
                    >
                      Auto-Fill Code
                    </button>
                  </div>
                )}

                <div>
                  <label htmlFor="otp-input" className="block text-xs font-mono text-emerald-300 mb-1">
                    6-Digit Verification Code
                  </label>
                  <input
                    id="otp-input"
                    type="text"
                    required
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value)}
                    placeholder="123456"
                    className="min-h-[44px] w-full rounded-lg border border-emerald-500/35 bg-[#030804] px-3 py-2 text-sm font-mono tracking-widest text-emerald-50 focus:outline-none focus:border-[#00FF41]"
                  />
                </div>
                <div className="flex gap-2">
                  <button
                    type="submit"
                    disabled={busy}
                    className="matrix-btn-primary min-h-[46px] flex-1 rounded-lg bg-[#00FF41] px-4 py-2.5 text-sm font-bold text-[#030804] disabled:opacity-50"
                  >
                    {busy ? 'Verifying...' : 'Verify & Enter'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMatrixChallengeId(null);
                      setPagerPreviewCode(null);
                      setPhoneConfirmation(null);
                      setOtpCode('');
                    }}
                    className="matrix-btn min-h-[46px] rounded-lg border border-emerald-500/40 px-3 py-2 text-xs text-emerald-200"
                  >
                    Back
                  </button>
                </div>
              </form>
            )}

            <div id={recaptchaContainerId} />
          </div>
        )}
      </section>
    </div>
  );
};
