import React, { useEffect, useState } from 'react';
import {
  Cog,
  KeyRound,
  Trash2,
  Download,
  LogOut,
  Save,
  Eye,
  EyeOff,
  Wand2,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Sparkles,
  QrCode,
  ShieldAlert,
  Globe,
  X,
  UserCheck,
} from 'lucide-react';
import type {
  CarDeviceInfo,
  CyberSettings,
  DeploymentLogEntry,
  OperatorProfile,
} from '../types/carPanel';
import type { AuthenticatedSession } from './AuthPortalView';
import type { CropFitPreference } from '../hooks/useDeviceViewport';
import { QrCodeDisplay } from './QrCodeDisplay';

interface HostInfo {
  localUrl: string;
  lanUrls: string[];
  port: number;
  hostMode: string;
}

interface ProfileViewProps {
  authSession: AuthenticatedSession | null;
  profile: OperatorProfile | null;
  connectedDevice: CarDeviceInfo | null;
  deploymentLogs: DeploymentLogEntry[];
  isCompact: boolean;
  cyberSettings: CyberSettings;
  cropFitPreference: CropFitPreference;
  getAuthHeaders: () => Promise<Record<string, string>>;
  onUpdateCyberSettings: (patch: Partial<CyberSettings>) => void;
  onChangeCropFit: (mode: CropFitPreference) => void;
  onProfileUpdated: (profile: OperatorProfile) => void;
  onUninstallPackage: (pkg: string) => Promise<void>;
  onClearDeploymentLogs: () => void;
  onSignOut: () => Promise<void>;
  onOpenAuthPortal: () => void;
  onOpenNetLink: () => void;
}

const PASS_IDEAS = [
  'Matrix Overdrive 88',
  'Green Rain Civic 42',
  'Bypass APK Fast 99',
];

export const ProfileView: React.FC<ProfileViewProps> = ({
  authSession,
  profile,
  connectedDevice,
  deploymentLogs,
  isCompact,
  cyberSettings,
  cropFitPreference,
  getAuthHeaders,
  onUpdateCyberSettings,
  onChangeCropFit,
  onProfileUpdated,
  onUninstallPackage,
  onClearDeploymentLogs,
  onSignOut,
  onOpenAuthPortal,
  onOpenNetLink,
}) => {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [hostInfo, setHostInfo] = useState<HostInfo | null>(null);

  // Profile editor fields
  const [displayNameInput, setDisplayNameInput] = useState(profile?.displayName || '');
  const [usernameInput, setUsernameInput] = useState(profile?.username || '');
  const [carRigInput, setCarRigInput] = useState(profile?.carRig || '');
  const [descriptionInput, setDescriptionInput] = useState(profile?.description || '');
  const [savingProfile, setSavingProfile] = useState(false);

  // Change password fields (MATRIX Account)
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);

  // Glitch wipe confirmation
  const [confirmWipeStep, setConfirmWipeStep] = useState(false);
  const [wipingApps, setWipingApps] = useState(false);
  const [wipeReport, setWipeReport] = useState<string | null>(null);

  const [statusBanner, setStatusBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (profile) {
      setDisplayNameInput(profile.displayName);
      setUsernameInput(profile.username);
      setCarRigInput(profile.carRig || '');
      setDescriptionInput(profile.description);
    }
  }, [profile]);

  useEffect(() => {
    fetch('/api/host-info')
      .then((r) => (r.ok ? r.json() : null))
      .then((d: HostInfo | null) => {
        if (d?.localUrl) setHostInfo(d);
      })
      .catch(() => undefined);
  }, []);

  if (!authSession || !profile) {
    return (
      <div className="space-y-5">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#00FF41]">
              Operator Profile &amp; Cyber Gear
            </h1>
            <p className="mt-1 text-xs sm:text-sm text-emerald-300/80">
              Sign in with Google, Phone, or a MATRIX Account to unlock your unique Friend QR code, stats, and glitch-recovery tools.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setSettingsOpen((s) => !s)}
            aria-label="Open Cyber Settings"
            className="cyber-gear-btn min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-[#00FF41]/50 bg-[#071309] px-3.5 py-2 text-xs font-mono font-semibold text-[#00FF41]"
          >
            <Cog className="cyber-gear-icon h-5 w-5" />
            <span className="hidden sm:inline">Settings</span>
          </button>
        </div>

        {settingsOpen && (
          <CyberSettingsPanel
            settings={cyberSettings}
            cropFitPreference={cropFitPreference}
            onUpdate={onUpdateCyberSettings}
            onChangeCropFit={onChangeCropFit}
            onClearLogs={onClearDeploymentLogs}
            onClose={() => setSettingsOpen(false)}
          />
        )}

        <div className="rounded-xl border border-emerald-500/30 bg-[#071309]/95 p-8 text-center space-y-4">
          <QrCode className="mx-auto h-10 w-10 text-[#00FF41]" />
          <h2 className="text-lg font-semibold text-emerald-50">
            Browsing in Guest Mode
          </h2>
          <p className="text-xs sm:text-sm text-emerald-300/80 max-w-md mx-auto">
            Sign in or create your custom MATRIX Account to get a permanent Unique QR Code, appear in NetLink friend search, and track car stats.
          </p>
          <button
            type="button"
            onClick={onOpenAuthPortal}
            className="matrix-btn-primary min-h-[44px] inline-flex items-center gap-2 rounded-lg bg-[#00FF41] px-5 py-2 text-sm font-bold text-[#030804]"
          >
            <UserCheck className="h-4 w-4" />
            Sign In / Create Account
          </button>
        </div>
      </div>
    );
  }

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusBanner(null);
    setSavingProfile(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/profiles/me', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          displayName: displayNameInput,
          username: usernameInput,
          carRig: carRigInput,
          description: descriptionInput,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; profile?: OperatorProfile; error?: string };
      if (!res.ok || !data.profile) throw new Error(data.error || 'Could not update profile.');
      onProfileUpdated(data.profile);
      setStatusBanner({ type: 'success', text: 'Profile & bio description saved to the Matrix.' });
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to save profile.',
      });
    } finally {
      setSavingProfile(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusBanner(null);
    if (newPassword.length < 6) {
      setStatusBanner({
        type: 'error',
        text: 'New password must be at least 6 characters (spaces & case are preserved).',
      });
      return;
    }
    setSavingPassword(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/auth/matrix/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) throw new Error(data.error || 'Password change failed.');
      setCurrentPassword('');
      setNewPassword('');
      setStatusBanner({ type: 'success', text: 'MATRIX password rotated successfully.' });
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to rotate password.',
      });
    } finally {
      setSavingPassword(false);
    }
  };

  const installedHistoryPkgs = Array.from(
    new Set([
      ...(profile.stats.installedPackages || []),
      ...deploymentLogs
        .filter((l) => l.status === 'success' && l.packageName)
        .map((l) => l.packageName),
    ]),
  );

  const handleGlitchWipeInstalledApps = async () => {
    if (!confirmWipeStep) {
      setConfirmWipeStep(true);
      return;
    }
    setWipingApps(true);
    setWipeReport(null);
    setStatusBanner(null);

    let removedCount = 0;
    const errors: string[] = [];

    if (connectedDevice && installedHistoryPkgs.length > 0) {
      for (const pkg of installedHistoryPkgs) {
        try {
          await onUninstallPackage(pkg);
          removedCount++;
        } catch (err) {
          errors.push(`${pkg}: ${err instanceof Error ? err.message : 'uninstall failed'}`);
        }
      }
    }

    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/profiles/me/stats', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ type: 'clear_installed_apps' }),
      });
      const data = (await res.json()) as { profile?: OperatorProfile };
      if (data.profile) onProfileUpdated(data.profile);
    } catch {
      // ignore stat clear failure
    }

    setConfirmWipeStep(false);
    setWipingApps(false);

    if (!connectedDevice && installedHistoryPkgs.length > 0) {
      setWipeReport(
        `Cleared ${installedHistoryPkgs.length} tracked package records locally. Connect your car panel if you also need to run pm uninstall on the dashboard.`,
      );
    } else if (errors.length > 0) {
      setWipeReport(`Removed ${removedCount} app(s) from ${connectedDevice?.model}. Warnings: ${errors.join('; ')}`);
    } else {
      setWipeReport(
        removedCount > 0
          ? `Successfully purged all ${removedCount} app(s) installed via CarPanel Matrix from ${connectedDevice?.model}.`
          : 'Zero tracked glitch apps left to purge. Panel slate is clean.',
      );
    }
  };

  const handleExportProfile = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      profile,
      cyberSettings,
      deploymentLogsCount: deploymentLogs.length,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${profile.username}_matrix_profile.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {/* Header Row with Top-Right Cyber Gear Settings Button */}
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#00FF41]">
            My Profile &amp; Matrix Stats
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-emerald-300/80">
            @{profile.username} · {profile.provider.toUpperCase()} Operator · {profile.friends.length} Friend(s)
          </p>
        </div>

        <button
          type="button"
          onClick={() => setSettingsOpen((s) => !s)}
          aria-expanded={settingsOpen}
          aria-label="Open Cyber Settings"
          className={`cyber-gear-btn min-h-[44px] inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-mono font-semibold transition-all shrink-0 ${
            settingsOpen
              ? 'border-[#00FF41] bg-[#00FF41] text-[#030804] shadow-[0_0_24px_rgba(0,255,65,0.45)]'
              : 'border-[#00FF41]/55 bg-[#071309] text-[#00FF41]'
          }`}
        >
          <Cog className="cyber-gear-icon h-5 w-5" />
          <span>Cyber Settings</span>
        </button>
      </div>

      {/* Cyber Settings Drawer/Panel */}
      {settingsOpen && (
        <CyberSettingsPanel
          settings={cyberSettings}
          cropFitPreference={cropFitPreference}
          onUpdate={onUpdateCyberSettings}
          onChangeCropFit={onChangeCropFit}
          onClearLogs={onClearDeploymentLogs}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {statusBanner && (
        <div
          role="status"
          className={`flex items-start gap-2.5 rounded-lg border p-3.5 text-xs sm:text-sm ${
            statusBanner.type === 'error'
              ? 'border-red-500/40 bg-red-950/30 text-red-300'
              : 'border-[#00FF41]/50 bg-emerald-950/40 text-[#00FF41]'
          }`}
        >
          {statusBanner.type === 'error' ? (
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          ) : (
            <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
          )}
          <span>{statusBanner.text}</span>
        </div>
      )}

      {/* Statistics Overview Grid */}
      <section aria-label="Operator statistics">
        <div className={`grid gap-3 ${isCompact ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-4'}`}>
          <div className="matrix-card rounded-xl border border-emerald-500/30 bg-[#071309]/95 p-4">
            <div className="text-xs text-emerald-400/80">Apps Installed</div>
            <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-[#00FF41]">
              {profile.stats.appsInstalled}
            </div>
          </div>
          <div className="matrix-card rounded-xl border border-emerald-500/30 bg-[#071309]/95 p-4">
            <div className="text-xs text-emerald-400/80">APKs Converted</div>
            <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-[#00FF41]">
              {profile.stats.apksConverted}
            </div>
          </div>
          <div className="matrix-card rounded-xl border border-emerald-500/30 bg-[#071309]/95 p-4">
            <div className="text-xs text-emerald-400/80">Gemini Queries</div>
            <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-[#00FF41]">
              {profile.stats.geminiQueries}
            </div>
          </div>
          <div className="matrix-card rounded-xl border border-emerald-500/30 bg-[#071309]/95 p-4">
            <div className="text-xs text-emerald-400/80">Car Links</div>
            <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-[#00FF41]">
              {profile.stats.carSessions}
            </div>
          </div>
        </div>
      </section>

      {/* Main Split: Unique QR Code + Edit Description & Identity */}
      <div className={`grid gap-4 ${isCompact ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-12'}`}>
        {/* Left: Unique Profile QR Code */}
        <section
          className={`${
            isCompact ? '' : 'lg:col-span-5'
          } rounded-xl border border-emerald-500/30 bg-[#071309]/95 p-5 flex flex-col items-center justify-between gap-4 text-center`}
        >
          <div>
            <div className="text-xs font-mono text-[#00FF41]">UNIQUE FRIEND QR CODE</div>
            <h2 className="mt-1 text-base font-semibold text-emerald-50">
              {profile.displayName}
            </h2>
            <p className="text-xs font-mono text-emerald-300/80">@{profile.username}</p>
          </div>

          <QrCodeDisplay value={profile.qrToken} label={profile.username} size={172} />

          <button
            type="button"
            onClick={onOpenNetLink}
            className="matrix-btn min-h-[42px] w-full inline-flex items-center justify-center gap-2 rounded-lg border border-emerald-500/40 bg-[#030804] px-3 py-2 text-xs font-semibold text-[#00FF41]"
          >
            <QrCode className="h-4 w-4" />
            Find &amp; Scan Friends in NetLink
          </button>
        </section>

        {/* Right: Edit Display Name, Username & Description */}
        <section
          className={`${
            isCompact ? '' : 'lg:col-span-7'
          } rounded-xl border border-emerald-500/30 bg-[#071309]/95 p-5 space-y-4`}
        >
          <h2 className="text-base font-semibold text-[#00FF41]">
            Profile Identity &amp; Description
          </h2>

          <form onSubmit={handleSaveProfile} className="space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="prof-display" className="block text-xs font-mono text-emerald-300 mb-1">
                  Display Name
                </label>
                <input
                  id="prof-display"
                  type="text"
                  required
                  value={displayNameInput}
                  onChange={(e) => setDisplayNameInput(e.target.value)}
                  className="min-h-[44px] w-full rounded-lg border border-emerald-500/35 bg-[#030804] px-3 py-2 text-sm text-emerald-50 focus:outline-none focus:border-[#00FF41]"
                />
              </div>
              <div>
                <label htmlFor="prof-user" className="block text-xs font-mono text-emerald-300 mb-1">
                  Username
                </label>
                <input
                  id="prof-user"
                  type="text"
                  required
                  value={usernameInput}
                  onChange={(e) => setUsernameInput(e.target.value)}
                  className="min-h-[44px] w-full rounded-lg border border-emerald-500/35 bg-[#030804] px-3 py-2 text-sm font-mono text-emerald-50 focus:outline-none focus:border-[#00FF41]"
                />
              </div>
            </div>

            <div>
              <label htmlFor="prof-rig" className="block text-xs font-mono text-emerald-300 mb-1">
                Car Rig / Head Unit Model
              </label>
              <input
                id="prof-rig"
                type="text"
                maxLength={80}
                value={carRigInput}
                onChange={(e) => setCarRigInput(e.target.value)}
                placeholder="e.g. 2025 BYD Seal · DiLink 4.0 / Teyes CC3"
                className="min-h-[44px] w-full rounded-lg border border-emerald-500/35 bg-[#030804] px-3 py-2 text-sm text-emerald-50 placeholder:text-emerald-700 focus:outline-none focus:border-[#00FF41]"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="prof-desc" className="text-xs font-mono text-emerald-300">
                  Description / Car Setup Bio
                </label>
                <span className="text-[11px] font-mono text-emerald-400/75 tabular-nums">
                  {descriptionInput.length}/280
                </span>
              </div>
              <textarea
                id="prof-desc"
                rows={3}
                maxLength={280}
                value={descriptionInput}
                onChange={(e) => setDescriptionInput(e.target.value)}
                placeholder="Tell NetLink drivers what Android head unit you run..."
                className="w-full rounded-lg border border-emerald-500/35 bg-[#030804] p-3 text-sm text-emerald-50 placeholder:text-emerald-700 focus:outline-none focus:border-[#00FF41]"
              />
            </div>

            <button
              type="submit"
              disabled={savingProfile}
              className="matrix-btn-primary min-h-[44px] inline-flex items-center gap-2 rounded-lg bg-[#00FF41] px-5 py-2 text-sm font-bold text-[#030804] disabled:opacity-50"
            >
              <Save className="h-4 w-4" />
              {savingProfile ? 'Saving...' : 'Save Description & Profile'}
            </button>
          </form>
        </section>
      </div>

      {/* Password Security + Glitch Recovery Row */}
      <div className={`grid gap-4 ${isCompact ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-2'}`}>
        {/* Change Password */}
        <section className="rounded-xl border border-emerald-500/30 bg-[#071309]/95 p-5 space-y-3.5">
          <div className="flex items-center gap-2 text-[#00FF41]">
            <KeyRound className="h-4 w-4" />
            <h2 className="text-base font-semibold">Change Password</h2>
          </div>

          {authSession.provider === 'matrix' ? (
            <form onSubmit={handleChangePassword} className="space-y-3">
              <div>
                <label htmlFor="chg-cur-pass" className="block text-xs font-mono text-emerald-300 mb-1">
                  Current Password (spaces &amp; case-sensitive)
                </label>
                <input
                  id="chg-cur-pass"
                  type={showPasswords ? 'text' : 'password'}
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="min-h-[44px] w-full rounded-lg border border-emerald-500/35 bg-[#030804] px-3 py-2 text-sm font-mono text-emerald-50 focus:outline-none focus:border-[#00FF41]"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label htmlFor="chg-new-pass" className="text-xs font-mono text-emerald-300">
                    New Password (min 6 chars · spaces allowed)
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const idea = PASS_IDEAS[Math.floor(Math.random() * PASS_IDEAS.length)];
                      setNewPassword(idea);
                      setShowPasswords(true);
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-mono text-[#00FF41] hover:underline"
                  >
                    <Wand2 className="h-3 w-3" />
                    Suggest
                  </button>
                </div>
                <div className="relative">
                  <input
                    id="chg-new-pass"
                    type={showPasswords ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="min-h-[44px] w-full rounded-lg border border-emerald-500/35 bg-[#030804] pl-3 pr-11 py-2 text-sm font-mono text-emerald-50 focus:outline-none focus:border-[#00FF41]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPasswords((s) => !s)}
                    aria-label={showPasswords ? 'Hide passwords' : 'Show passwords'}
                    className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[38px] min-w-[38px] flex items-center justify-center text-emerald-400 hover:text-[#00FF41]"
                  >
                    {showPasswords ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={savingPassword}
                className="matrix-btn min-h-[44px] inline-flex items-center gap-2 rounded-lg border border-[#00FF41]/55 bg-[#030804] px-4 py-2 text-xs font-semibold text-[#00FF41] disabled:opacity-50"
              >
                <KeyRound className="h-4 w-4" />
                {savingPassword ? 'Rotating...' : 'Update MATRIX Password'}
              </button>
            </form>
          ) : (
            <p className="text-xs sm:text-sm text-emerald-300/80 leading-relaxed">
              You signed in using <strong className="text-[#00FF41]">{authSession.provider.toUpperCase()}</strong>. Password &amp; authentication secrets are managed directly by your {authSession.provider === 'google' ? 'Google Account' : 'Phone Carrier OTP'}.
            </p>
          )}
        </section>

        {/* Delete All Apps Installed Via This App (Glitch Recovery) */}
        <section className="rounded-xl border border-red-500/35 bg-[#071309]/95 p-5 space-y-3.5">
          <div className="flex items-center gap-2 text-red-300">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            <h2 className="text-base font-semibold">Glitch Recovery: Purge Installed Apps</h2>
          </div>

          <p className="text-xs text-emerald-200/80 leading-relaxed">
            If an installed APK is making your dashboard lag or glitch, wipe every app sideloaded via CarPanel Matrix in one sweep ({installedHistoryPkgs.length} tracked package{installedHistoryPkgs.length === 1 ? '' : 's'}).
          </p>

          {installedHistoryPkgs.length > 0 && (
            <div className="max-h-24 overflow-y-auto rounded-lg border border-emerald-500/20 bg-[#030804] p-2.5 text-[11px] font-mono text-emerald-300 space-y-1">
              {installedHistoryPkgs.map((pkg) => (
                <div key={pkg} className="truncate">
                  · {pkg}
                </div>
              ))}
            </div>
          )}

          {wipeReport && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-950/30 p-3 text-xs font-mono text-amber-200">
              {wipeReport}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleGlitchWipeInstalledApps()}
              disabled={wipingApps}
              className="matrix-btn-danger min-h-[44px] inline-flex items-center gap-2 rounded-lg border border-red-500/60 bg-red-950/40 px-4 py-2 text-xs font-bold text-red-200 disabled:opacity-50"
            >
              {confirmWipeStep ? <AlertTriangle className="h-4 w-4" /> : <Trash2 className="h-4 w-4" />}
              {wipingApps
                ? 'Uninstalling Apps...'
                : confirmWipeStep
                  ? `Confirm Purge (${installedHistoryPkgs.length} Apps)`
                  : 'Delete All Apps Installed via App'}
            </button>

            {confirmWipeStep && !wipingApps && (
              <button
                type="button"
                onClick={() => setConfirmWipeStep(false)}
                className="matrix-btn min-h-[44px] rounded-lg border border-emerald-500/35 bg-[#030804] px-3 py-2 text-xs text-emerald-200"
              >
                Cancel
              </button>
            )}
          </div>
        </section>
      </div>

      {/* More Profile Actions + Local Host Info + Sign Out */}
      <section className="rounded-xl border border-emerald-500/25 bg-[#071309]/95 p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="space-y-1 text-xs font-mono text-emerald-300/80">
          <div className="flex items-center gap-1.5 text-[#00FF41] font-semibold">
            <Globe className="h-4 w-4" />
            <span>{hostInfo?.hostMode || 'Local Web Host'}</span>
          </div>
          <div>
            Local: {hostInfo?.localUrl || 'http://localhost:3000'}
            {hostInfo?.lanUrls?.[0] ? ` · LAN: ${hostInfo.lanUrls[0]}` : ''}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportProfile}
            className="matrix-btn min-h-[44px] inline-flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-[#030804] px-3.5 py-2 text-xs font-semibold text-[#00FF41]"
          >
            <Download className="h-4 w-4" />
            Export Profile JSON
          </button>

          <button
            type="button"
            onClick={onClearDeploymentLogs}
            className="matrix-btn min-h-[44px] inline-flex items-center gap-2 rounded-lg border border-emerald-500/35 bg-[#030804] px-3.5 py-2 text-xs font-medium text-emerald-200"
          >
            Clear Session Logs
          </button>

          <button
            type="button"
            onClick={() => void onSignOut()}
            className="matrix-btn-danger min-h-[44px] inline-flex items-center gap-2 rounded-lg border border-red-500/50 bg-[#030804] px-3.5 py-2 text-xs font-semibold text-red-300"
          >
            <LogOut className="h-4 w-4" />
            Sign Out
          </button>
        </div>
      </section>
    </div>
  );
};

interface CyberSettingsPanelProps {
  settings: CyberSettings;
  cropFitPreference: CropFitPreference;
  onUpdate: (patch: Partial<CyberSettings>) => void;
  onChangeCropFit: (mode: CropFitPreference) => void;
  onClearLogs: () => void;
  onClose: () => void;
}

const CyberSettingsPanel: React.FC<CyberSettingsPanelProps> = ({
  settings,
  cropFitPreference,
  onUpdate,
  onChangeCropFit,
  onClearLogs,
  onClose,
}) => {
  return (
    <section
      aria-label="Cyber Settings"
      className="rounded-xl border border-[#00FF41]/55 bg-[#071309]/95 p-5 space-y-4 shadow-[0_0_28px_rgba(0,255,65,0.18)]"
    >
      <div className="flex items-center justify-between border-b border-emerald-500/25 pb-3">
        <div className="flex items-center gap-2 text-[#00FF41]">
          <Cog className="cyber-gear-icon h-5 w-5" />
          <h2 className="text-base font-bold">Cyber Gear Console Settings</h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Cyber Settings"
          className="matrix-btn min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg border border-emerald-500/35 bg-[#030804] text-emerald-200"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <button
          type="button"
          onClick={() => onUpdate({ matrixRainEnabled: !settings.matrixRainEnabled })}
          className={`matrix-btn min-h-[54px] rounded-lg border p-3 text-left ${
            settings.matrixRainEnabled
              ? 'border-[#00FF41] bg-emerald-950/50 text-[#00FF41]'
              : 'border-emerald-500/25 bg-[#030804] text-emerald-200'
          }`}
        >
          <div className="font-mono font-semibold">Matrix Digital Rain</div>
          <div className="text-emerald-300/75 mt-0.5">
            {settings.matrixRainEnabled ? 'Active in background' : 'Paused for stealth'}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onUpdate({ hyperGlow: !settings.hyperGlow })}
          className={`matrix-btn min-h-[54px] rounded-lg border p-3 text-left ${
            settings.hyperGlow
              ? 'border-[#00FF41] bg-emerald-950/50 text-[#00FF41]'
              : 'border-emerald-500/25 bg-[#030804] text-emerald-200'
          }`}
        >
          <div className="font-mono font-semibold flex items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5" />
            Hyper Phosphor Glow
          </div>
          <div className="text-emerald-300/75 mt-0.5">
            {settings.hyperGlow ? 'Overclocked neon aura ON' : 'Standard phosphor glow'}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onUpdate({ autoCarFlagsOnConvert: !settings.autoCarFlagsOnConvert })}
          className={`matrix-btn min-h-[54px] rounded-lg border p-3 text-left ${
            settings.autoCarFlagsOnConvert
              ? 'border-[#00FF41] bg-emerald-950/50 text-[#00FF41]'
              : 'border-emerald-500/25 bg-[#030804] text-emerald-200'
          }`}
        >
          <div className="font-mono font-semibold">Auto-Inject Car Flags</div>
          <div className="text-emerald-300/75 mt-0.5">
            {settings.autoCarFlagsOnConvert ? 'Car Launcher manifest enabled' : 'Manual per APK'}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onUpdate({ soundFxEnabled: !settings.soundFxEnabled })}
          className={`matrix-btn min-h-[54px] rounded-lg border p-3 text-left ${
            settings.soundFxEnabled
              ? 'border-[#00FF41] bg-emerald-950/50 text-[#00FF41]'
              : 'border-emerald-500/25 bg-[#030804] text-emerald-200'
          }`}
        >
          <div className="font-mono font-semibold">Cyber Synth Chimes</div>
          <div className="text-emerald-300/75 mt-0.5">
            {settings.soundFxEnabled ? 'Audio chimes ON' : 'Muted'}
          </div>
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-emerald-500/20 text-xs">
        <div className="space-y-1.5">
          <div className="font-mono text-emerald-300">Telemetry Poll Frequency</div>
          <div className="flex gap-2">
            {([1500, 2500, 5000] as const).map((ms) => (
              <button
                key={ms}
                type="button"
                onClick={() => onUpdate({ telemetryPollMs: ms })}
                className={`matrix-btn min-h-[40px] flex-1 rounded-lg border px-3 font-mono ${
                  settings.telemetryPollMs === ms
                    ? 'border-[#00FF41] bg-[#00FF41] text-[#030804] font-bold'
                    : 'border-emerald-500/30 bg-[#030804] text-emerald-200'
                }`}
              >
                {(ms / 1000).toFixed(1)}s
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="font-mono text-emerald-300">Device Viewport Crop Mode</div>
          <div className="flex gap-2">
            {(['auto', 'mobile', 'pc'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => onChangeCropFit(mode)}
                className={`matrix-btn min-h-[40px] flex-1 rounded-lg border px-2 font-mono capitalize ${
                  cropFitPreference === mode
                    ? 'border-[#00FF41] bg-[#00FF41] text-[#030804] font-bold'
                    : 'border-emerald-500/30 bg-[#030804] text-emerald-200'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-emerald-500/20 text-xs">
        <div className="flex flex-wrap items-center gap-3 text-emerald-200">
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.defaultInstallFlags.replace}
              onChange={(e) =>
                onUpdate({
                  defaultInstallFlags: { ...settings.defaultInstallFlags, replace: e.target.checked },
                })
              }
              className="h-4 w-4 accent-[#00FF41]"
            />
            <span>ADB Replace (-r)</span>
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.defaultInstallFlags.downgrade}
              onChange={(e) =>
                onUpdate({
                  defaultInstallFlags: { ...settings.defaultInstallFlags, downgrade: e.target.checked },
                })
              }
              className="h-4 w-4 accent-[#00FF41]"
            />
            <span>Downgrade (-d)</span>
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.defaultInstallFlags.grantPermissions}
              onChange={(e) =>
                onUpdate({
                  defaultInstallFlags: {
                    ...settings.defaultInstallFlags,
                    grantPermissions: e.target.checked,
                  },
                })
              }
              className="h-4 w-4 accent-[#00FF41]"
            />
            <span>Auto-Grant (-g)</span>
          </label>
        </div>

        <button
          type="button"
          onClick={onClearLogs}
          className="matrix-btn min-h-[38px] rounded-lg border border-emerald-500/35 bg-[#030804] px-3 py-1.5 text-xs font-mono text-emerald-200"
        >
          Reset Install Logs
        </button>
      </div>
    </section>
  );
};
