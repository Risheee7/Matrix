import React, { useCallback, useEffect, useState } from 'react';
import {
  Search,
  ScanLine,
  UserPlus,
  UserCheck,
  QrCode,
  Users,
  X,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import type { OperatorProfile, PublicOperatorProfile } from '../types/carPanel';
import { QrCodeDisplay } from './QrCodeDisplay';
import { QrScannerModal } from './QrScannerModal';

interface NetLinkViewProps {
  myProfile: OperatorProfile | null;
  isCompact: boolean;
  getAuthHeaders: () => Promise<Record<string, string>>;
  onProfileUpdated: (profile: OperatorProfile) => void;
  onOpenAuthPortal: () => void;
}

export const NetLinkView: React.FC<NetLinkViewProps> = ({
  myProfile,
  isCompact,
  getAuthHeaders,
  onProfileUpdated,
  onOpenAuthPortal,
}) => {
  const [profiles, setProfiles] = useState<PublicOperatorProfile[]>([]);
  const [searchInput, setSearchInput] = useState('');
  const [filterTab, setFilterTab] = useState<'all' | 'friends'>('all');
  const [loading, setLoading] = useState(true);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [qrModalProfile, setQrModalProfile] = useState<PublicOperatorProfile | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadProfiles = useCallback(async (query = '') => {
    setLoading(true);
    try {
      const qs = query.trim() ? `?q=${encodeURIComponent(query.trim())}` : '';
      const res = await fetch(`/api/profiles${qs}`);
      const data = (await res.json()) as { ok?: boolean; profiles?: PublicOperatorProfile[] };
      if (res.ok && Array.isArray(data.profiles)) {
        setProfiles(data.profiles);
      }
    } catch {
      // ignore transient error
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadProfiles('');
  }, [loadProfiles]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void loadProfiles(searchInput);
  };

  const handleAddFriend = async (targetIdentifier: string, cardId?: string) => {
    if (!myProfile) {
      setFeedback({ type: 'error', text: 'Sign in first to add friends on NetLink!' });
      return;
    }
    setFeedback(null);
    setBusyId(cardId || 'scan');
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/friends/add', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ target: targetIdentifier }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        profile?: OperatorProfile;
        addedFriend?: PublicOperatorProfile;
        error?: string;
      };
      if (!res.ok || !data.profile) {
        throw new Error(data.error || 'Could not add friend.');
      }
      onProfileUpdated(data.profile);
      setScannerOpen(false);
      setFeedback({
        type: 'success',
        text: `Linked with ${data.addedFriend?.displayName || 'operator'} (@${data.addedFriend?.username || 'driver'})!`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to add friend.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleRemoveFriend = async (friendId: string) => {
    if (!myProfile) return;
    setFeedback(null);
    setBusyId(friendId);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/friends/${encodeURIComponent(friendId)}`, {
        method: 'DELETE',
        headers,
      });
      const data = (await res.json()) as { profile?: OperatorProfile; error?: string };
      if (!res.ok || !data.profile) throw new Error(data.error || 'Could not remove friend.');
      onProfileUpdated(data.profile);
      setFeedback({ type: 'success', text: 'Friend link removed.' });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to remove friend.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const friendIds = new Set(myProfile?.friends || []);
  const visibleProfiles =
    filterTab === 'friends' ? profiles.filter((p) => friendIds.has(p.id)) : profiles;

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#00FF41]">
            NetLink · Matrix Operator Directory
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-emerald-300/80">
            Browse every created driver profile, search by display name or @username, or scan a unique QR code to squad up.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setFilterTab('all')}
            className={`matrix-btn min-h-[40px] rounded-lg border px-3 py-1.5 text-xs font-mono font-semibold ${
              filterTab === 'all'
                ? 'border-[#00FF41] bg-[#00FF41] text-[#030804]'
                : 'border-emerald-500/35 bg-[#071309] text-emerald-200'
            }`}
          >
            All Profiles ({profiles.length})
          </button>
          <button
            type="button"
            onClick={() => setFilterTab('friends')}
            className={`matrix-btn min-h-[40px] rounded-lg border px-3 py-1.5 text-xs font-mono font-semibold ${
              filterTab === 'friends'
                ? 'border-[#00FF41] bg-[#00FF41] text-[#030804]'
                : 'border-emerald-500/35 bg-[#071309] text-emerald-200'
            }`}
          >
            Friends ({friendIds.size})
          </button>
        </div>
      </div>

      {/* Friend Search Bar + Search Button + QR Scanner Button right next to Search */}
      <form
        onSubmit={handleSearchSubmit}
        className="rounded-xl border border-emerald-500/30 bg-[#071309]/95 p-3.5 sm:p-4 flex flex-col sm:flex-row gap-2.5"
      >
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-emerald-400" />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search friend by display name or @username..."
            aria-label="Search profiles by display name or username"
            className="min-h-[44px] w-full rounded-lg border border-emerald-500/35 bg-[#030804] pl-9 pr-3 py-2 text-sm text-emerald-50 placeholder:text-emerald-600 focus:outline-none focus:border-[#00FF41]"
          />
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="submit"
            className="matrix-btn-primary min-h-[44px] flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 rounded-lg bg-[#00FF41] px-4 py-2 text-sm font-bold text-[#030804] whitespace-nowrap shrink-0"
          >
            <Search className="h-4 w-4" />
            Search
          </button>

          <button
            type="button"
            onClick={() => setScannerOpen(true)}
            aria-label="Scan Friend QR Code"
            className="matrix-btn min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg border border-[#00FF41]/60 bg-[#030804] px-4 py-2 text-sm font-semibold text-[#00FF41] whitespace-nowrap shrink-0"
          >
            <ScanLine className="h-4 w-4" />
            <span>Scan QR</span>
          </button>
        </div>
      </form>

      {feedback && (
        <div
          role="status"
          className={`flex items-start gap-2.5 rounded-lg border p-3.5 text-xs sm:text-sm ${
            feedback.type === 'error'
              ? 'border-red-500/40 bg-red-950/30 text-red-300'
              : 'border-[#00FF41]/50 bg-emerald-950/40 text-[#00FF41]'
          }`}
        >
          {feedback.type === 'error' ? (
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          ) : (
            <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {!myProfile && (
        <div className="rounded-xl border border-emerald-500/25 bg-[#071309]/90 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs">
          <span className="text-emerald-200">
            Want your own Matrix QR card in NetLink and friend invites? Sign in or create a MATRIX Account.
          </span>
          <button
            type="button"
            onClick={onOpenAuthPortal}
            className="matrix-btn-primary min-h-[40px] rounded-lg bg-[#00FF41] px-4 py-2 text-xs font-bold text-[#030804] shrink-0"
          >
            Sign In / Join NetLink
          </button>
        </div>
      )}

      {/* All Created Profiles Grid */}
      {loading ? (
        <div className="rounded-xl border border-emerald-500/25 bg-[#071309]/95 p-8 text-center text-xs font-mono text-[#00FF41]">
          Scanning NetLink for Matrix drivers...
        </div>
      ) : visibleProfiles.length === 0 ? (
        <div className="rounded-xl border border-emerald-500/25 bg-[#071309]/95 p-8 text-center space-y-3">
          <Users className="mx-auto h-8 w-8 text-emerald-500/70" />
          <div className="text-sm font-semibold text-emerald-100">
            No matching profiles found
          </div>
          <p className="text-xs text-emerald-300/75">
            {filterTab === 'friends'
              ? 'Add friends by clicking Add Friend on any profile or scanning their QR code.'
              : 'Try a different display name or username, or create the first MATRIX Account!'}
          </p>
          {searchInput && (
            <button
              type="button"
              onClick={() => {
                setSearchInput('');
                void loadProfiles('');
              }}
              className="matrix-btn min-h-[40px] rounded-lg border border-emerald-500/40 bg-[#030804] px-4 py-1.5 text-xs text-[#00FF41]"
            >
              Show All Profiles
            </button>
          )}
        </div>
      ) : (
        <div className={`grid gap-4 ${isCompact ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-2'}`}>
          {visibleProfiles.map((op) => {
            const isSelf = myProfile?.id === op.id;
            const isFriend = friendIds.has(op.id);
            return (
              <article
                key={op.id}
                className="matrix-card rounded-xl border border-emerald-500/25 bg-[#071309]/95 p-4 sm:p-5 flex flex-col justify-between gap-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="text-base font-bold text-[#00FF41] truncate">
                      {op.displayName}
                    </h2>
                    <div className="text-xs font-mono text-emerald-300/80 truncate">
                      @{op.username} · {op.provider.toUpperCase()}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setQrModalProfile(op)}
                    aria-label={`View unique QR code for ${op.displayName}`}
                    className="matrix-btn min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-[#030804] px-2.5 py-1.5 text-xs font-mono text-[#00FF41] shrink-0"
                  >
                    <QrCode className="h-4 w-4" />
                    QR
                  </button>
                </div>

                {op.carRig && (
                  <div className="text-[11px] font-mono text-[#00FF41]/90 truncate">
                    Rig: {op.carRig}
                  </div>
                )}

                <p className="text-xs sm:text-sm text-emerald-100/85 line-clamp-2">
                  {op.description || 'Cruising the Matrix with a custom Android car head unit.'}
                </p>

                <div className="flex items-center justify-between gap-2 border-t border-emerald-500/20 pt-3">
                  <div className="text-[11px] font-mono tabular-nums text-emerald-400/85">
                    {op.stats.appsInstalled} apps · {op.stats.apksConverted} APKs · {op.stats.carSessions} drives
                  </div>

                  {isSelf ? (
                    <span className="text-xs font-mono font-semibold text-[#00FF41]">
                      You
                    </span>
                  ) : isFriend ? (
                    <button
                      type="button"
                      onClick={() => void handleRemoveFriend(op.id)}
                      disabled={busyId === op.id}
                      className="matrix-btn min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-[#00FF41]/55 bg-emerald-950/50 px-3 py-1.5 text-xs font-semibold text-[#00FF41] shrink-0"
                    >
                      <UserCheck className="h-3.5 w-3.5" />
                      {busyId === op.id ? 'Updating...' : 'Friends'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleAddFriend(op.qrToken, op.id)}
                      disabled={busyId === op.id}
                      className="matrix-btn-primary min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-[#00FF41] px-3 py-1.5 text-xs font-bold text-[#030804] shrink-0 disabled:opacity-50"
                    >
                      <UserPlus className="h-3.5 w-3.5" />
                      {busyId === op.id ? 'Adding...' : 'Add Friend'}
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Unique Profile QR Preview Modal */}
      {qrModalProfile && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`QR Code for ${qrModalProfile.displayName}`}
        >
          <div className="w-full max-w-sm rounded-xl border border-[#00FF41]/50 bg-[#071309] p-5 space-y-4 text-center shadow-[0_0_32px_rgba(0,255,65,0.22)]">
            <div className="flex items-center justify-between border-b border-emerald-500/20 pb-3">
              <div className="text-left">
                <h2 className="text-base font-bold text-[#00FF41]">{qrModalProfile.displayName}</h2>
                <p className="text-xs font-mono text-emerald-300/80">@{qrModalProfile.username}</p>
              </div>
              <button
                type="button"
                onClick={() => setQrModalProfile(null)}
                aria-label="Close QR popup"
                className="matrix-btn min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg border border-emerald-500/35 bg-[#030804] text-emerald-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex justify-center">
              <QrCodeDisplay
                value={qrModalProfile.qrToken}
                label={qrModalProfile.username}
                size={200}
              />
            </div>

            {myProfile && myProfile.id !== qrModalProfile.id && !friendIds.has(qrModalProfile.id) && (
              <button
                type="button"
                onClick={() => {
                  const token = qrModalProfile.qrToken;
                  setQrModalProfile(null);
                  void handleAddFriend(token, qrModalProfile.id);
                }}
                className="matrix-btn-primary min-h-[44px] w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#00FF41] px-4 py-2 text-sm font-bold text-[#030804]"
              >
                <UserPlus className="h-4 w-4" />
                Add Friend Now
              </button>
            )}
          </div>
        </div>
      )}

      {/* QR Scanner Modal */}
      <QrScannerModal
        isOpen={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetected={async (scanned) => {
          await handleAddFriend(scanned, 'scan');
        }}
      />
    </div>
  );
};
