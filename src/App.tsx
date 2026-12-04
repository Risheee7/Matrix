import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Cable,
  Package,
  Layers,
  Sparkles,
  Smartphone,
  Monitor,
  UserCheck,
  Users,
  UserCircle2,
} from 'lucide-react';
import { onAuthStateChanged } from 'firebase/auth';
import type {
  CarDeviceInfo,
  CyberSettings,
  DeploymentLogEntry,
  InstalledApp,
  InstallFlags,
  OperatorProfile,
  TelemetrySnapshot,
} from './types/carPanel';
import type { CarPanelDriver } from './lib/telemetryCollector';
import { auth, signOutFirebase } from './lib/firebase';
import { useDeviceViewport } from './hooks/useDeviceViewport';
import { MatrixRainCanvas } from './components/MatrixRainCanvas';
import { ConnectionView } from './components/ConnectionView';
import { AnalyticsView } from './components/AnalyticsView';
import { ApkConverterView } from './components/ApkConverterView';
import { AppManagerView } from './components/AppManagerView';
import { GeminiOracleView } from './components/GeminiOracleView';
import { NetLinkView } from './components/NetLinkView';
import { ProfileView } from './components/ProfileView';
import { AuthPortalView, type AuthenticatedSession } from './components/AuthPortalView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { playCyberChime } from './lib/cyberSynth';

type ActiveTab = 'connection' | 'analytics' | 'converter' | 'apps' | 'netlink' | 'gemini' | 'profile';

const NAV_ITEMS: Array<{ id: Exclude<ActiveTab, 'profile'>; label: string; icon: typeof Cable }> = [
  { id: 'connection', label: 'Connect', icon: Cable },
  { id: 'analytics', label: 'Vitals', icon: Activity },
  { id: 'converter', label: 'Convert', icon: Package },
  { id: 'apps', label: 'Apps', icon: Layers },
  { id: 'netlink', label: 'NetLink', icon: Users },
  { id: 'gemini', label: 'Gemini', icon: Sparkles },
];

const DEFAULT_CYBER_SETTINGS: CyberSettings = {
  matrixRainEnabled: true,
  hyperGlow: false,
  telemetryPollMs: 2500,
  defaultInstallFlags: {
    replace: true,
    downgrade: true,
    grantPermissions: true,
  },
  autoCarFlagsOnConvert: true,
  matrixPulseFeedback: true,
  soundFxEnabled: true,
};

function AppShell() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('connection');
  const viewport = useDeviceViewport();
  const isCompact = viewport.effectiveLayout === 'mobile';

  const [authSession, setAuthSession] = useState<AuthenticatedSession | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [isGuestMode, setIsGuestMode] = useState(false);
  const [myProfile, setMyProfile] = useState<OperatorProfile | null>(null);

  const [cyberSettings, setCyberSettings] = useState<CyberSettings>(DEFAULT_CYBER_SETTINGS);

  const driverRef = useRef<CarPanelDriver | null>(null);
  const [connectedDevice, setConnectedDevice] = useState<CarDeviceInfo | null>(null);
  const [latestTelemetry, setLatestTelemetry] = useState<TelemetrySnapshot | null>(null);
  const [telemetryHistory, setTelemetryHistory] = useState<TelemetrySnapshot[]>([]);
  const [isPolling, setIsPolling] = useState(false);
  const [installedApps, setInstalledApps] = useState<InstalledApp[]>([]);
  const [deploymentLogs, setDeploymentLogs] = useState<DeploymentLogEntry[]>([]);

  useEffect(() => {
    document.body.classList.toggle('hyper-glow', cyberSettings.hyperGlow);
    return () => {
      document.body.classList.remove('hyper-glow');
    };
  }, [cyberSettings.hyperGlow]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      if (fbUser) {
        const isPhone = fbUser.providerData.some((p) => p.providerId === 'phone');
        const idToken = await fbUser.getIdToken().catch(() => undefined);
        setAuthSession({
          provider: isPhone ? 'phone' : 'google',
          uid: fbUser.uid,
          displayName: fbUser.displayName || fbUser.email?.split('@')[0] || fbUser.phoneNumber || 'Operator',
          email: fbUser.email || undefined,
          phoneNumber: fbUser.phoneNumber || undefined,
          bearerToken: idToken,
        });
        setIsGuestMode(false);
      }
      setAuthChecked(true);
    });
    return () => unsub();
  }, []);

  const getAuthHeaders = useCallback(async (): Promise<Record<string, string>> => {
    if (!authSession) return {};
    // Prefer 2-part Matrix HMAC bearer tokens issued for Matrix, GIS Google, or Matrix SMS sessions
    if (authSession.bearerToken && authSession.bearerToken.split('.').length === 2) {
      return { Authorization: `Bearer ${authSession.bearerToken}` };
    }
    const freshToken =
      (await auth.currentUser?.getIdToken().catch(() => undefined)) || authSession.bearerToken;
    return freshToken ? { Authorization: `Bearer ${freshToken}` } : {};
  }, [authSession]);

  useEffect(() => {
    if (!authSession) {
      setMyProfile(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const headers = await getAuthHeaders();
        if (!headers.Authorization) return;
        const res = await fetch('/api/profiles/sync', {
          method: 'POST',
          headers,
        });
        const data = (await res.json()) as { profile?: OperatorProfile };
        if (!cancelled && res.ok && data.profile) {
          setMyProfile(data.profile);
        }
      } catch {
        // ignore transient sync issue
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authSession, getAuthHeaders]);

  const recordStat = useCallback(
    async (
      type: 'app_installed' | 'apk_converted' | 'gemini_query' | 'car_session',
      packageName?: string,
    ) => {
      if (!authSession) return;
      try {
        const headers = await getAuthHeaders();
        if (!headers.Authorization) return;
        const res = await fetch('/api/profiles/me/stats', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({ type, packageName }),
        });
        const data = (await res.json()) as { profile?: OperatorProfile };
        if (res.ok && data.profile) {
          setMyProfile(data.profile);
        }
      } catch {
        // ignore stat sync failure
      }
    },
    [authSession, getAuthHeaders],
  );

  const handleSignOut = async () => {
    if (authSession?.provider === 'google' || authSession?.provider === 'phone') {
      await signOutFirebase().catch(() => undefined);
    }
    setAuthSession(null);
    setMyProfile(null);
    setIsGuestMode(false);
    setActiveTab('connection');
  };

  const sampleTelemetry = useCallback(async () => {
    const driver = driverRef.current;
    if (!driver) return;
    setIsPolling(true);
    try {
      const snap = await driver.getTelemetry();
      setLatestTelemetry(snap);
      setTelemetryHistory((prev) => [...prev.slice(-29), snap]);
    } catch {
      // Keep prior samples on transient polling errors
    } finally {
      setIsPolling(false);
    }
  }, []);

  const refreshApps = useCallback(async (includeSystem = false) => {
    const driver = driverRef.current;
    if (!driver) return;
    const list = await driver.listInstalledApps(includeSystem);
    setInstalledApps(list);
  }, []);

  useEffect(() => {
    if (!connectedDevice) return;
    void sampleTelemetry();
    void refreshApps(false);
    const interval = setInterval(() => {
      void sampleTelemetry();
    }, cyberSettings.telemetryPollMs);
    return () => clearInterval(interval);
  }, [connectedDevice, sampleTelemetry, refreshApps, cyberSettings.telemetryPollMs]);

  const handleConnected = async (driver: CarPanelDriver, device: CarDeviceInfo) => {
    if (driverRef.current) {
      await driverRef.current.disconnect().catch(() => undefined);
    }
    driverRef.current = driver;
    setTelemetryHistory([]);
    setLatestTelemetry(null);
    setConnectedDevice(device);
    playCyberChime('connect', cyberSettings.soundFxEnabled);
    void recordStat('car_session');
  };

  const handleDisconnect = async () => {
    if (driverRef.current) {
      await driverRef.current.disconnect().catch(() => undefined);
      driverRef.current = null;
    }
    setConnectedDevice(null);
    setLatestTelemetry(null);
    setTelemetryHistory([]);
    setInstalledApps([]);
  };

  const handleInstallPayloads = async (
    fileName: string,
    packageName: string,
    payloads: Array<{ name: string; bytes: Uint8Array }>,
    flags: InstallFlags,
  ): Promise<{ success: boolean; output: string }> => {
    const driver = driverRef.current;
    if (!driver || !connectedDevice) {
      return { success: false, output: 'No car panel connected.' };
    }

    const logId = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setDeploymentLogs((prev) => [
      {
        id: logId,
        timestamp: Date.now(),
        fileName,
        packageName,
        transport: connectedDevice.transport,
        status: 'transferring',
        progressPct: 0,
        detail: 'Beaming bytes...',
      },
      ...prev,
    ]);

    try {
      const result = await driver.installPayloads(payloads, flags, (stage, pct) => {
        setDeploymentLogs((prev) =>
          prev.map((item) =>
            item.id === logId
              ? {
                  ...item,
                  status: stage,
                  progressPct: pct,
                  detail: stage === 'transferring' ? 'Pushing payload...' : 'Installing on car...',
                }
              : item,
          ),
        );
      });

      setDeploymentLogs((prev) =>
        prev.map((item) =>
          item.id === logId
            ? {
                ...item,
                status: result.success ? 'success' : 'failed',
                progressPct: 100,
                detail: result.output,
              }
            : item,
        ),
      );

      if (result.success) {
        playCyberChime('install', cyberSettings.soundFxEnabled);
        void refreshApps(false);
        void recordStat('app_installed', packageName);
      }

      return result;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Installation failed';
      setDeploymentLogs((prev) =>
        prev.map((item) =>
          item.id === logId
            ? { ...item, status: 'failed', progressPct: 0, detail: message }
            : item,
        ),
      );
      return { success: false, output: message };
    }
  };

  const handleUpdateCyberSettings = (patch: Partial<CyberSettings>) => {
    setCyberSettings((prev) => ({ ...prev, ...patch }));
  };

  const showAuthScreen = authChecked && !authSession && !isGuestMode;

  return (
    <div className="relative min-h-screen bg-[#030804] text-emerald-100 flex flex-col">
      <MatrixRainCanvas enabled={cyberSettings.matrixRainEnabled} />

      {/* Clean 3-Zone Top Navigation Bar */}
      <header className="sticky top-0 z-30 h-11 border-b border-emerald-500/25 bg-[#030804]/90 backdrop-blur-md px-4 sm:px-6 flex items-center justify-between gap-4 sm:gap-8">
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            setActiveTab('connection');
          }}
          className="font-display text-base sm:text-lg font-bold tracking-tight text-[#00FF41] whitespace-nowrap shrink-0"
        >
          CarPanel Matrix
        </a>

        {/* Desktop Nav Links */}
        {!showAuthScreen && (
          <nav
            className={`${isCompact ? 'hidden' : 'hidden md:flex'} items-center gap-2.5 text-sm font-medium`}
            aria-label="Primary navigation"
          >
            {NAV_ITEMS.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`matrix-tab-btn py-1 px-2.5 rounded-lg transition-all whitespace-nowrap shrink-0 ${
                    active
                      ? 'border-[#00FF41]/70 bg-[#071309] text-[#00FF41] shadow-[0_0_16px_rgba(0,255,65,0.32)]'
                      : 'text-emerald-300/80 hover:text-[#00FF41]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>
        )}

        {/* Single Primary Action: Dedicated Profile Button (or Sign In on auth gate) */}
        <div className="shrink-0">
          {!showAuthScreen ? (
            <button
              type="button"
              onClick={() => setActiveTab('profile')}
              aria-label="Open Operator Profile"
              className={`matrix-btn inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-mono font-semibold whitespace-nowrap shrink-0 ${
                activeTab === 'profile'
                  ? 'border-[#00FF41] bg-[#00FF41] text-[#030804] shadow-[0_0_18px_rgba(0,255,65,0.45)]'
                  : 'border-emerald-500/45 bg-[#071309] text-[#00FF41]'
              }`}
            >
              <UserCircle2 className="h-4 w-4" />
              <span>{myProfile ? `@${myProfile.username}` : 'Profile'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setIsGuestMode(true)}
              className="matrix-btn rounded-lg border border-emerald-500/40 bg-[#071309] px-3 py-1.5 text-xs font-mono font-medium text-[#00FF41] whitespace-nowrap shrink-0"
            >
              Guest Mode
            </button>
          )}
        </div>
      </header>

      {/* Auto-Cropped Workspace Frame */}
      <div
        className={`relative z-10 flex-1 w-full mx-auto px-4 sm:px-6 pt-4 ${
          isCompact ? 'pb-24 max-w-[430px]' : 'pb-12 max-w-5xl'
        }`}
      >
        {/* Subtle Device Auto-Crop & Operator Strip */}
        <div className="mb-5 flex flex-wrap items-center justify-between gap-2 border-b border-emerald-500/20 pb-3 text-xs font-mono text-emerald-400/80">
          <div className="flex flex-wrap items-center gap-2">
            {viewport.effectiveLayout === 'mobile' ? (
              <Smartphone className="h-3.5 w-3.5 text-[#00FF41]" />
            ) : (
              <Monitor className="h-3.5 w-3.5 text-[#00FF41]" />
            )}
            <span className="tabular-nums">
              {viewport.osName} {viewport.detectedDevice.toUpperCase()} ({viewport.width}×{viewport.height})
            </span>
            {authSession && (
              <>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => setActiveTab('profile')}
                  className="inline-flex items-center gap-1 text-[#00FF41] hover:underline"
                >
                  <UserCheck className="h-3.5 w-3.5" />
                  {myProfile?.username || authSession.username
                    ? `@${myProfile?.username || authSession.username}`
                    : authSession.displayName}{' '}
                  ({authSession.provider.toUpperCase()})
                </button>
              </>
            )}
          </div>

          <div className="flex items-center gap-1 rounded-lg border border-emerald-500/25 bg-[#071309] p-0.5">
            {(['auto', 'mobile', 'pc'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => viewport.setCropFitPreference(mode)}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium capitalize transition-all ${
                  viewport.cropFitPreference === mode
                    ? 'matrix-btn-primary bg-[#00FF41] text-[#030804] font-bold'
                    : 'matrix-tab-btn text-emerald-300/80 hover:text-[#00FF41]'
                }`}
              >
                {mode === 'auto' ? 'Auto Crop' : mode === 'mobile' ? 'Mobile Crop' : 'PC Crop'}
              </button>
            ))}
          </div>
        </div>

        {/* Main Content or Sign-In/Sign-Up Portal */}
        <main>
          {showAuthScreen ? (
            <AuthPortalView
              isCompact={isCompact}
              onAuthenticated={(session) => {
                setAuthSession(session);
                setIsGuestMode(false);
              }}
              onContinueAsGuest={() => setIsGuestMode(true)}
            />
          ) : (
            <>
              {activeTab === 'connection' && (
                <ConnectionView
                  connectedDevice={connectedDevice}
                  isCompact={isCompact}
                  onConnected={handleConnected}
                  onDisconnect={handleDisconnect}
                  onOpenAnalytics={() => setActiveTab('analytics')}
                />
              )}

              {activeTab === 'analytics' && (
                <AnalyticsView
                  device={connectedDevice}
                  telemetry={latestTelemetry}
                  history={telemetryHistory}
                  isPolling={isPolling}
                  isCompact={isCompact}
                  onRefreshNow={() => void sampleTelemetry()}
                  onGoConnect={() => setActiveTab('connection')}
                />
              )}

              {activeTab === 'converter' && (
                <ApkConverterView
                  connectedDevice={connectedDevice}
                  isCompact={isCompact}
                  defaultCarFlags={cyberSettings.autoCarFlagsOnConvert}
                  defaultInstallFlags={cyberSettings.defaultInstallFlags}
                  onApkConverted={() => {
                    playCyberChime('convert', cyberSettings.soundFxEnabled);
                    void recordStat('apk_converted');
                  }}
                  onInstallPayloads={handleInstallPayloads}
                  onGoConnect={() => setActiveTab('connection')}
                />
              )}

              {activeTab === 'apps' && (
                <AppManagerView
                  device={connectedDevice}
                  isCompact={isCompact}
                  installedApps={installedApps}
                  deploymentLogs={deploymentLogs}
                  defaultInstallFlags={cyberSettings.defaultInstallFlags}
                  onRefreshApps={refreshApps}
                  onLaunchApp={async (pkg) => {
                    if (driverRef.current) await driverRef.current.launchApp(pkg);
                  }}
                  onForceStopApp={async (pkg) => {
                    if (driverRef.current) await driverRef.current.forceStopApp(pkg);
                  }}
                  onUninstallApp={async (pkg) => {
                    if (driverRef.current) {
                      await driverRef.current.uninstallApp(pkg);
                      await refreshApps(false);
                    }
                  }}
                  onRunShell={async (cmd) => {
                    if (!driverRef.current) return '';
                    return driverRef.current.runShell(cmd);
                  }}
                  onInstallPayloads={handleInstallPayloads}
                  onGoConnect={() => setActiveTab('connection')}
                />
              )}

              {activeTab === 'netlink' && (
                <NetLinkView
                  myProfile={myProfile}
                  isCompact={isCompact}
                  getAuthHeaders={getAuthHeaders}
                  onProfileUpdated={setMyProfile}
                  onOpenAuthPortal={() => setIsGuestMode(false)}
                />
              )}

              {activeTab === 'gemini' && (
                <GeminiOracleView
                  connectedDevice={connectedDevice}
                  viewport={viewport}
                  onQueryCompleted={() => void recordStat('gemini_query')}
                />
              )}

              {activeTab === 'profile' && (
                <ProfileView
                  authSession={authSession}
                  profile={myProfile}
                  connectedDevice={connectedDevice}
                  deploymentLogs={deploymentLogs}
                  isCompact={isCompact}
                  cyberSettings={cyberSettings}
                  cropFitPreference={viewport.cropFitPreference}
                  getAuthHeaders={getAuthHeaders}
                  onUpdateCyberSettings={handleUpdateCyberSettings}
                  onChangeCropFit={viewport.setCropFitPreference}
                  onProfileUpdated={setMyProfile}
                  onUninstallPackage={async (pkg) => {
                    if (driverRef.current) {
                      await driverRef.current.uninstallApp(pkg);
                      await refreshApps(false);
                    }
                  }}
                  onClearDeploymentLogs={() => setDeploymentLogs([])}
                  onSignOut={handleSignOut}
                  onOpenAuthPortal={() => setIsGuestMode(false)}
                  onOpenNetLink={() => setActiveTab('netlink')}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Mobile Thumb-Zone Bottom Navigation Bar */}
      {!showAuthScreen && (
        <nav
          aria-label="Mobile navigation"
          className={`${
            isCompact ? 'grid' : 'grid md:hidden'
          } fixed bottom-0 left-0 right-0 z-40 h-13 border-t border-emerald-500/30 bg-[#030804]/95 backdrop-blur-md grid-cols-6 items-center`}
        >
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors ${
                  active ? 'text-[#00FF41]' : 'text-emerald-400/65'
                }`}
              >
                <Icon className="h-4 w-4" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppShell />
    </ErrorBoundary>
  );
}
