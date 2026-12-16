import React, { useEffect, useRef, useState } from 'react';
import {
  ALL_LCC_BADGE_IDS,
  LCC_BADGE_CATALOG,
  REPORT_CATEGORIES,
  REPORT_NO_CHEATING_NOTICE,
  type LccAccount,
  type LccBadgeId,
  type ModerationReport,
  type ReportCategory,
  type StaffAuditEntry,
  type StaffMemberRecord,
  type StaffProfile,
  type StaffUserLookup,
} from '@lichessreview/review-core';

export interface StaffApiResult<T = Record<string, unknown>> {
  ok: boolean;
  status?: number;
  data?: T;
  error?: string;
}

export interface DesktopStaffBridge {
  getProfile: () => Promise<StaffApiResult<StaffProfile>>;
  toggleTag: (tag: 'MOD' | 'HELPER', visible: boolean) => Promise<StaffApiResult<{ badges: string[] }>>;
  submitReport: (payload: {
    category: ReportCategory;
    target: string;
    reason: string;
    queue?: 'user' | 'helper';
  }) => Promise<StaffApiResult<{ report: ModerationReport }>>;
  listReports: (
    queue?: 'user' | 'helper' | 'all',
    status?: 'open' | 'resolved' | 'dismissed' | 'all'
  ) => Promise<StaffApiResult<{ reports: ModerationReport[] }>>;
  updateReport: (
    id: string,
    status: 'open' | 'resolved' | 'dismissed',
    resolutionNote?: string
  ) => Promise<StaffApiResult<{ report: ModerationReport }>>;
  lookupUser: (username: string) => Promise<StaffApiResult<StaffUserLookup>>;
  setUserAvatar: (username: string, dataUrl: string) => Promise<{ ok: boolean; url?: string; error?: string }>;
  removeUserAvatar: (username: string) => Promise<StaffApiResult>;
  banUser: (username: string, reason: string) => Promise<StaffApiResult>;
  unbanUser: (username: string) => Promise<StaffApiResult>;
  setUserBadges: (username: string, badges: string[]) => Promise<StaffApiResult<{ badges: string[] }>>;
  listRevokedPlugins: () => Promise<
    StaffApiResult<{
      revoked: Array<{ id: string; versions?: string[]; caseId: string; reason: string; revokedAt: string; by?: string }>;
    }>
  >;
  revokePlugin: (id: string, reason: string) => Promise<StaffApiResult>;
  unrevokePlugin: (id: string) => Promise<StaffApiResult>;
  listRoles: () => Promise<StaffApiResult<{ members: StaffMemberRecord[] }>>;
  setRole: (username: string, role: 'moderator' | 'helper' | 'user') => Promise<StaffApiResult>;
  getAuditLog: () => Promise<StaffApiResult<{ entries: StaffAuditEntry[] }>>;
}

declare global {
  interface Window {
    lichessClientStaff?: DesktopStaffBridge;
  }
}

const MOD_ASSIGNABLE_SET = new Set<LccBadgeId>([
  'CONTRIB',
  'YT',
  'TW',
  'CREATOR',
  'COACH',
  'SUPPORTER',
  'VIP',
]);

async function resizeFileToAvatarDataUrl(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('Please choose a PNG, JPEG, or WebP image.');
  if (file.size > 5 * 1024 * 1024) throw new Error('Source image must be under 5 MB.');
  const objUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read image.'));
      el.src = objUrl;
    });
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable.');
    const minSide = Math.min(img.naturalWidth || img.width, img.naturalHeight || img.height);
    const sx = Math.floor(((img.naturalWidth || img.width) - minSide) / 2);
    const sy = Math.floor(((img.naturalHeight || img.height) - minSide) / 2);
    ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
    const webp = canvas.toDataURL('image/webp', 0.85);
    return webp.startsWith('data:image/webp;base64,') ? webp : canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(objUrl);
  }
}

export const ReportCenterPanel: React.FC<{
  lccAccount: LccAccount | null;
  staffBridge?: DesktopStaffBridge;
  onSignIn: () => void;
  onBanner: (b: { kind: 'info' | 'success' | 'error'; text: string }) => void;
}> = ({ lccAccount, staffBridge, onSignIn, onBanner }) => {
  const [category, setCategory] = useState<ReportCategory>('pfp');
  const [target, setTarget] = useState('');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const selectedCat = REPORT_CATEGORIES.find((c) => c.id === category) ?? REPORT_CATEGORIES[0];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!staffBridge) {
      onBanner({ kind: 'error', text: 'In-app reporting is available in the Outpost desktop app.' });
      return;
    }
    if (!target.trim() || reason.trim().length < 5) {
      onBanner({ kind: 'error', text: 'Please fill in the target and a brief explanation (5+ characters).' });
      return;
    }
    setSubmitting(true);
    try {
      const res = await staffBridge.submitReport({
        category,
        target: target.trim(),
        reason: reason.trim(),
        queue: 'user',
      });
      if (!res.ok) {
        onBanner({ kind: 'error', text: res.error || 'Could not submit report.' });
        return;
      }
      setTarget('');
      setReason('');
      onBanner({ kind: 'success', text: 'Report submitted to Outpost staff. Thank you!' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div>
      <div className="pl-box-top">
        <div>
          <h1 className="pl-box-title">Report an Outpost Issue</h1>
          <p className="pl-box-subtitle">
            Report inappropriate Outpost profile pictures (PFPs), themes, plugins, or badges directly to staff.
          </p>
        </div>
      </div>

      <div className="pl-box-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div
          style={{
            padding: '12px 14px',
            borderRadius: 4,
            background: 'var(--c-brag-tint)',
            border: '1px solid color-mix(in srgb, var(--c-brag) 50%, transparent)',
            color: 'var(--c-font-clearer)',
            fontSize: 13,
            lineHeight: 1.5,
          }}
        >
          <strong>Important — Not for Chess Cheating Reports:</strong> {REPORT_NO_CHEATING_NOTICE}
        </div>

        {!lccAccount ? (
          <div style={{ padding: '14px 0', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 13, color: 'var(--c-font-dim)' }}>
              Sign in with your Lichess account to submit a report (prevents anonymous spam).
            </span>
            <button type="button" className="pl-btn pl-btn-primary" onClick={onSignIn}>
              Sign in with Lichess
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 620 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <span className="pl-label">What are you reporting?</span>
              <select
                className="pl-select"
                value={category}
                onChange={(e) => setCategory(e.target.value as ReportCategory)}
              >
                {REPORT_CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
              <span style={{ fontSize: 12, color: 'var(--c-font-dim)' }}>{selectedCat.description}</span>
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <span className="pl-label">Target (username, plugin ID, or theme name)</span>
              <input
                type="text"
                className="pl-input"
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                placeholder={selectedCat.targetPlaceholder}
                maxLength={120}
              />
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <span className="pl-label">Reason & details</span>
              <textarea
                className="pl-input"
                rows={4}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Explain what is wrong with this PFP, theme, plugin, or badge..."
                maxLength={1000}
              />
            </label>

            <div>
              <button type="submit" className="pl-btn pl-btn-primary" disabled={submitting}>
                {submitting ? 'Submitting...' : 'Submit Report to Staff'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};

type StaffSubTab = 'reports' | 'helper-reports' | 'users' | 'plugins' | 'roles' | 'audit';

export const StaffModerationPanel: React.FC<{
  profile: StaffProfile;
  staffBridge: DesktopStaffBridge;
  onProfileRefresh: () => void;
  onBanner: (b: { kind: 'info' | 'success' | 'error'; text: string }) => void;
}> = ({ profile, staffBridge, onProfileRefresh, onBanner }) => {
  const isHelperOnly = profile.role === 'helper';
  const [subTab, setSubTab] = useState<StaffSubTab>(isHelperOnly ? 'helper-reports' : 'reports');

  // Reports state
  const [reports, setReports] = useState<ModerationReport[]>([]);
  const [statusFilter, setStatusFilter] = useState<'open' | 'resolved' | 'dismissed' | 'all'>('open');
  const [loadingReports, setLoadingReports] = useState(false);

  // Helper report submission state
  const [hCategory, setHCategory] = useState<ReportCategory>('pfp');
  const [hTarget, setHTarget] = useState('');
  const [hReason, setHReason] = useState('');
  const [hSubmitting, setHSubmitting] = useState(false);

  // User & PFP lookup state
  const [lookupInput, setLookupInput] = useState('');
  const [lookedUpUser, setLookedUpUser] = useState<StaffUserLookup | null>(null);
  const [banReasonInput, setBanReasonInput] = useState('');
  const [userBusy, setUserBusy] = useState(false);
  const staffPfpFileRef = useRef<HTMLInputElement | null>(null);

  // Plugin takedowns state
  const [revokedPlugins, setRevokedPlugins] = useState<
    Array<{ id: string; versions?: string[]; caseId: string; reason: string; revokedAt: string; by?: string }>
  >([]);
  const [revokePluginId, setRevokePluginId] = useState('');
  const [revokeReason, setRevokeReason] = useState('');

  // Staff roles state (Owner)
  const [staffMembers, setStaffMembers] = useState<StaffMemberRecord[]>([]);
  const [roleUsername, setRoleUsername] = useState('');
  const [roleChoice, setRoleChoice] = useState<'moderator' | 'helper' | 'user'>('moderator');

  // Audit log
  const [auditEntries, setAuditEntries] = useState<StaffAuditEntry[]>([]);

  const loadReports = async (queue: 'user' | 'helper') => {
    setLoadingReports(true);
    try {
      const res = await staffBridge.listReports(queue, statusFilter);
      if (res.ok && res.data) {
        setReports(res.data.reports ?? []);
      } else if (!res.ok) {
        onBanner({ kind: 'error', text: res.error || 'Could not load reports.' });
      }
    } finally {
      setLoadingReports(false);
    }
  };

  const loadRevokedPlugins = async () => {
    const res = await staffBridge.listRevokedPlugins();
    if (res.ok && res.data) setRevokedPlugins(res.data.revoked ?? []);
  };

  const loadRoles = async () => {
    const res = await staffBridge.listRoles();
    if (res.ok && res.data) setStaffMembers(res.data.members ?? []);
  };

  const loadAudit = async () => {
    const res = await staffBridge.getAuditLog();
    if (res.ok && res.data) setAuditEntries(res.data.entries ?? []);
  };

  useEffect(() => {
    if (subTab === 'reports' && profile.permissions.viewUserReports) {
      void loadReports('user');
    } else if (subTab === 'helper-reports') {
      void loadReports('helper');
    } else if (subTab === 'plugins' && profile.permissions.revokePlugins) {
      void loadRevokedPlugins();
    } else if (subTab === 'roles' && profile.permissions.viewUserReports) {
      void loadRoles();
    } else if (subTab === 'audit' && profile.permissions.viewAuditLog) {
      void loadAudit();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subTab, statusFilter, profile.role]);

  const handleToggleTag = async (tag: 'MOD' | 'HELPER', visible: boolean) => {
    const res = await staffBridge.toggleTag(tag, visible);
    if (!res.ok) {
      onBanner({ kind: 'error', text: res.error || `Could not toggle ${tag} tag.` });
      return;
    }
    onBanner({ kind: 'success', text: `${tag} badge ${visible ? 'shown' : 'hidden'} on Lichess.` });
    onProfileRefresh();
  };

  const handleSubmitHelperReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hTarget.trim() || hReason.trim().length < 5) {
      onBanner({ kind: 'error', text: 'Enter a target and details (5+ chars).' });
      return;
    }
    setHSubmitting(true);
    try {
      const res = await staffBridge.submitReport({
        category: hCategory,
        target: hTarget.trim(),
        reason: hReason.trim(),
        queue: 'helper',
      });
      if (!res.ok) {
        onBanner({ kind: 'error', text: res.error || 'Failed to submit helper report.' });
        return;
      }
      setHTarget('');
      setHReason('');
      onBanner({ kind: 'success', text: 'Helper report escalated to staff.' });
      void loadReports('helper');
    } finally {
      setHSubmitting(false);
    }
  };

  const handleReportStatus = async (id: string, nextStatus: 'resolved' | 'dismissed' | 'open') => {
    const res = await staffBridge.updateReport(id, nextStatus);
    if (!res.ok) {
      onBanner({ kind: 'error', text: res.error || 'Could not update report.' });
      return;
    }
    onBanner({ kind: 'success', text: `Report marked ${nextStatus}.` });
    void loadReports(subTab === 'helper-reports' ? 'helper' : 'user');
  };

  const handleLookupUser = async (rawName?: string) => {
    const targetName = (rawName ?? lookupInput).trim().replace(/^@/, '');
    if (!targetName) return;
    setLookupInput(targetName);
    setUserBusy(true);
    try {
      const res = await staffBridge.lookupUser(targetName);
      if (!res.ok || !res.data) {
        onBanner({ kind: 'error', text: res.error || 'Could not look up user.' });
        setLookedUpUser(null);
        return;
      }
      setLookedUpUser(res.data);
    } finally {
      setUserBusy(false);
    }
  };

  const handleStaffRemovePfp = async (username: string) => {
    setUserBusy(true);
    try {
      const res = await staffBridge.removeUserAvatar(username);
      if (!res.ok) {
        onBanner({ kind: 'error', text: res.error || 'Could not remove avatar.' });
        return;
      }
      onBanner({ kind: 'success', text: `Removed profile picture for @${username}.` });
      if (lookedUpUser?.username === username.toLowerCase()) {
        await handleLookupUser(username);
      }
    } finally {
      setUserBusy(false);
    }
  };

  const handleStaffUploadPfp = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !lookedUpUser) return;
    setUserBusy(true);
    try {
      const dataUrl = await resizeFileToAvatarDataUrl(file);
      const res = await staffBridge.setUserAvatar(lookedUpUser.username, dataUrl);
      if (!res.ok) {
        onBanner({ kind: 'error', text: res.error || 'Could not replace user avatar.' });
        return;
      }
      onBanner({ kind: 'success', text: `Updated profile picture for @${lookedUpUser.username}.` });
      await handleLookupUser(lookedUpUser.username);
    } catch (err) {
      onBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Image upload failed.' });
    } finally {
      setUserBusy(false);
    }
  };

  const handleBanToggle = async (user: StaffUserLookup) => {
    setUserBusy(true);
    try {
      const res = user.banned
        ? await staffBridge.unbanUser(user.username)
        : await staffBridge.banUser(user.username, banReasonInput.trim() || 'Violated avatar guidelines.');
      if (!res.ok) {
        onBanner({ kind: 'error', text: res.error || 'Ban action failed.' });
        return;
      }
      setBanReasonInput('');
      onBanner({
        kind: 'success',
        text: user.banned ? `Unbanned @${user.username}.` : `Banned @${user.username} from uploading PFPs and removed their avatar.`,
      });
      await handleLookupUser(user.username);
    } finally {
      setUserBusy(false);
    }
  };

  const handleToggleUserBadge = async (user: StaffUserLookup, badgeId: LccBadgeId) => {
    const current = user.badges.filter((b) =>
      profile.permissions.manageAllBadges ? true : MOD_ASSIGNABLE_SET.has(b as LccBadgeId)
    );
    const next = current.includes(badgeId) ? current.filter((b) => b !== badgeId) : [...current, badgeId];
    setUserBusy(true);
    try {
      const res = await staffBridge.setUserBadges(user.username, next);
      if (!res.ok) {
        onBanner({ kind: 'error', text: res.error || 'Could not update badges.' });
        return;
      }
      onBanner({ kind: 'success', text: `Updated badges for @${user.username}.` });
      await handleLookupUser(user.username);
    } finally {
      setUserBusy(false);
    }
  };

  const handleRevokePlugin = async (pluginId: string, reason: string) => {
    const cleanId = pluginId.trim().toLowerCase();
    if (!cleanId) return;
    const res = await staffBridge.revokePlugin(cleanId, reason.trim() || 'Removed by Outpost staff.');
    if (!res.ok) {
      onBanner({ kind: 'error', text: res.error || 'Could not revoke plugin.' });
      return;
    }
    setRevokePluginId('');
    setRevokeReason('');
    onBanner({ kind: 'success', text: `Plugin "${cleanId}" revoked across all Outpost users.` });
    void loadRevokedPlugins();
  };

  const handleUnrevokePlugin = async (pluginId: string) => {
    const res = await staffBridge.unrevokePlugin(pluginId);
    if (!res.ok) {
      onBanner({ kind: 'error', text: res.error || 'Could not lift plugin takedown.' });
      return;
    }
    onBanner({ kind: 'success', text: `Lifted takedown for plugin "${pluginId}".` });
    void loadRevokedPlugins();
  };

  const handleAssignRole = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetUser = roleUsername.trim().replace(/^@/, '');
    if (!targetUser) return;
    const res = await staffBridge.setRole(targetUser, roleChoice);
    if (!res.ok) {
      onBanner({ kind: 'error', text: res.error || 'Could not update role.' });
      return;
    }
    setRoleUsername('');
    onBanner({ kind: 'success', text: `Set @${targetUser} role to ${roleChoice}.` });
    void loadRoles();
  };

  return (
    <div>
      <div className="pl-box-top" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h1 className="pl-box-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span>{isHelperOnly ? 'Helper Reports' : 'Staff Moderation Panel'}</span>
            <span className="pl-badge pl-badge-builtin">{profile.role.toUpperCase()}</span>
          </h1>
          <p className="pl-box-subtitle">
            Signed in as <strong>@{profile.username}</strong> — verified via Lichess OAuth.
          </p>
        </div>

        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          {profile.permissions.toggleModTag && (
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={profile.modBadgeVisible}
                onChange={(e) => void handleToggleTag('MOD', e.target.checked)}
              />
              <span>Show MOD tag</span>
            </label>
          )}
          {profile.permissions.toggleHelperTag && (
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={profile.helperBadgeVisible}
                onChange={(e) => void handleToggleTag('HELPER', e.target.checked)}
              />
              <span>Show HELPER tag</span>
            </label>
          )}
        </div>
      </div>

      <div className="pl-box-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {profile.discordPermsNote && (
          <div
            style={{
              padding: '10px 14px',
              borderRadius: 4,
              background: 'var(--c-primary-tint)',
              border: '1px solid var(--c-primary-tint-border)',
              fontSize: 13,
              color: 'var(--c-font-clearer)',
            }}
          >
            {profile.discordPermsNote}
          </div>
        )}

        {/* Sub-navigation */}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', borderBottom: '1px solid var(--c-border)', paddingBottom: 10 }}>
          {profile.permissions.viewUserReports && (
            <button
              type="button"
              className={`pl-btn ${subTab === 'reports' ? 'pl-btn-primary' : ''}`}
              onClick={() => setSubTab('reports')}
            >
              User Reports
            </button>
          )}
          {profile.permissions.viewHelperReports && (
            <button
              type="button"
              className={`pl-btn ${subTab === 'helper-reports' ? 'pl-btn-primary' : ''}`}
              onClick={() => setSubTab('helper-reports')}
            >
              Helper Reports
            </button>
          )}
          {profile.permissions.manageAnyPfp && (
            <button
              type="button"
              className={`pl-btn ${subTab === 'users' ? 'pl-btn-primary' : ''}`}
              onClick={() => setSubTab('users')}
            >
              Users, PFPs & Badges
            </button>
          )}
          {profile.permissions.revokePlugins && (
            <button
              type="button"
              className={`pl-btn ${subTab === 'plugins' ? 'pl-btn-primary' : ''}`}
              onClick={() => setSubTab('plugins')}
            >
              Plugin Takedowns
            </button>
          )}
          {profile.permissions.manageRoles && (
            <button
              type="button"
              className={`pl-btn ${subTab === 'roles' ? 'pl-btn-primary' : ''}`}
              onClick={() => setSubTab('roles')}
            >
              Staff Roles
            </button>
          )}
          {profile.permissions.viewAuditLog && (
            <button
              type="button"
              className={`pl-btn ${subTab === 'audit' ? 'pl-btn-primary' : ''}`}
              onClick={() => setSubTab('audit')}
            >
              Audit Log
            </button>
          )}
        </div>

        {/* USER REPORTS & HELPER REPORTS */}
        {(subTab === 'reports' || subTab === 'helper-reports') && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {subTab === 'helper-reports' && profile.permissions.submitHelperReports && (
              <form
                onSubmit={handleSubmitHelperReport}
                style={{
                  padding: 14,
                  borderRadius: 4,
                  background: 'var(--c-bg-mid)',
                  border: '1px solid var(--c-border)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <strong style={{ fontSize: 13.5, color: 'var(--c-font-clearer)' }}>
                  Escalate to Staff (Helper Report)
                </strong>
                <div style={{ fontSize: 12, color: 'var(--c-font-dim)' }}>{REPORT_NO_CHEATING_NOTICE}</div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <select
                    className="pl-select"
                    style={{ maxWidth: 210 }}
                    value={hCategory}
                    onChange={(e) => setHCategory(e.target.value as ReportCategory)}
                  >
                    {REPORT_CATEGORIES.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    className="pl-input"
                    style={{ flex: 1, minWidth: 180 }}
                    value={hTarget}
                    onChange={(e) => setHTarget(e.target.value)}
                    placeholder="Target username, plugin ID, or theme"
                  />
                </div>
                <textarea
                  className="pl-input"
                  rows={2}
                  value={hReason}
                  onChange={(e) => setHReason(e.target.value)}
                  placeholder="Details for Owner / Moderators..."
                />
                <div>
                  <button type="submit" className="pl-btn pl-btn-primary" disabled={hSubmitting}>
                    {hSubmitting ? 'Sending...' : 'Send Helper Report'}
                  </button>
                </div>
              </form>
            )}

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <div style={{ display: 'flex', gap: 6 }}>
                {(['open', 'resolved', 'dismissed', 'all'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    className={`pl-btn ${statusFilter === st ? 'pl-btn-primary' : ''}`}
                    onClick={() => setStatusFilter(st)}
                  >
                    {st[0].toUpperCase() + st.slice(1)}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="pl-btn"
                onClick={() => void loadReports(subTab === 'helper-reports' ? 'helper' : 'user')}
              >
                Refresh
              </button>
            </div>

            {loadingReports ? (
              <div style={{ fontSize: 13, color: 'var(--c-font-dim)' }}>Loading reports...</div>
            ) : reports.length === 0 ? (
              <div style={{ fontSize: 13, color: 'var(--c-font-dim)', padding: '12px 0' }}>
                No {statusFilter === 'all' ? '' : statusFilter} reports in this queue.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {reports.map((r) => (
                  <div
                    key={r.id}
                    style={{
                      padding: 12,
                      borderRadius: 4,
                      border: '1px solid var(--c-border)',
                      background: 'var(--c-bg-mid)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <span className="pl-badge pl-badge-warn">{r.category.toUpperCase()}</span>
                        <strong style={{ color: 'var(--c-font-clearer)' }}>{r.target}</strong>
                        <span className="pl-badge">{r.status}</span>
                      </div>
                      <span style={{ fontSize: 11.5, color: 'var(--c-font-dim)' }}>
                        Reported by @{r.reporterUsername} ({r.reporterRole}) · {new Date(r.createdAt).toLocaleString()}
                      </span>
                    </div>
                    <div style={{ fontSize: 13, color: 'var(--c-font-clear)', whiteSpace: 'pre-wrap' }}>{r.reason}</div>
                    {r.resolvedBy && (
                      <div style={{ fontSize: 11.5, color: 'var(--c-font-dim)' }}>
                        Updated by @{r.resolvedBy} {r.resolutionNote ? `— ${r.resolutionNote}` : ''}
                      </div>
                    )}
                    {profile.permissions.viewUserReports && (
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        {(r.category === 'pfp' || r.category === 'badge' || r.category === 'voice') && (
                          <>
                            <button
                              type="button"
                              className="pl-btn"
                              onClick={() => {
                                setSubTab('users');
                                void handleLookupUser(r.target);
                              }}
                            >
                              Inspect @{r.target}
                            </button>
                            {r.category === 'pfp' && (
                              <button
                                type="button"
                                className="pl-btn pl-btn-danger"
                                onClick={() => void handleStaffRemovePfp(r.target)}
                              >
                                Remove PFP
                              </button>
                            )}
                          </>
                        )}
                        {r.category === 'plugin' && profile.permissions.revokePlugins && (
                          <button
                            type="button"
                            className="pl-btn pl-btn-danger"
                            onClick={() => void handleRevokePlugin(r.target, `Report ${r.id}: ${r.reason.slice(0, 140)}`)}
                          >
                            Revoke Plugin
                          </button>
                        )}
                        {r.status !== 'resolved' && (
                          <button
                            type="button"
                            className="pl-btn pl-btn-primary"
                            onClick={() => void handleReportStatus(r.id, 'resolved')}
                          >
                            Resolve
                          </button>
                        )}
                        {r.status !== 'dismissed' && (
                          <button
                            type="button"
                            className="pl-btn"
                            onClick={() => void handleReportStatus(r.id, 'dismissed')}
                          >
                            Dismiss
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* USERS, PFPS & BADGES */}
        {subTab === 'users' && profile.permissions.manageAnyPfp && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', gap: 8, maxWidth: 480 }}>
              <input
                type="text"
                className="pl-input"
                value={lookupInput}
                onChange={(e) => setLookupInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleLookupUser();
                }}
                placeholder="Enter Lichess username (e.g. some_user)"
              />
              <button
                type="button"
                className="pl-btn pl-btn-primary"
                disabled={userBusy}
                onClick={() => void handleLookupUser()}
              >
                Look Up
              </button>
            </div>

            {lookedUpUser && (
              <div
                style={{
                  padding: 16,
                  borderRadius: 4,
                  border: '1px solid var(--c-border)',
                  background: 'var(--c-bg-mid)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 14,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
                  {lookedUpUser.avatarUrl ? (
                    <img
                      src={lookedUpUser.avatarUrl}
                      alt=""
                      style={{ width: 64, height: 64, borderRadius: '50%', objectFit: 'cover', border: '1px solid var(--c-border)' }}
                    />
                  ) : (
                    <div
                      style={{
                        width: 64,
                        height: 64,
                        borderRadius: '50%',
                        background: 'var(--c-bg-page)',
                        border: '1px solid var(--c-border)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: 11,
                        color: 'var(--c-font-dim)',
                      }}
                    >
                      No PFP
                    </div>
                  )}
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <strong style={{ fontSize: 16, color: 'var(--c-font-clearer)' }}>@{lookedUpUser.username}</strong>
                      <span className="pl-badge pl-badge-builtin">{lookedUpUser.role.toUpperCase()}</span>
                      {lookedUpUser.banned && <span className="pl-badge pl-badge-warn">PFP BANNED</span>}
                    </div>
                    {lookedUpUser.banned && lookedUpUser.banReason && (
                      <div style={{ fontSize: 12, color: 'var(--c-bad-text)', marginTop: 4 }}>Ban reason: {lookedUpUser.banReason}</div>
                    )}
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  <input
                    ref={staffPfpFileRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    style={{ display: 'none' }}
                    onChange={(e) => void handleStaffUploadPfp(e)}
                  />
                  <button
                    type="button"
                    className="pl-btn pl-btn-primary"
                    disabled={userBusy}
                    onClick={() => staffPfpFileRef.current?.click()}
                  >
                    Change / Upload PFP
                  </button>
                  <button
                    type="button"
                    className="pl-btn pl-btn-danger"
                    disabled={userBusy || !lookedUpUser.avatarUrl}
                    onClick={() => void handleStaffRemovePfp(lookedUpUser.username)}
                  >
                    Remove PFP
                  </button>
                </div>

                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  {!lookedUpUser.banned && (
                    <input
                      type="text"
                      className="pl-input"
                      style={{ maxWidth: 280 }}
                      value={banReasonInput}
                      onChange={(e) => setBanReasonInput(e.target.value)}
                      placeholder="Ban reason (optional)"
                    />
                  )}
                  <button
                    type="button"
                    className={`pl-btn ${lookedUpUser.banned ? '' : 'pl-btn-danger'}`}
                    disabled={userBusy}
                    onClick={() => void handleBanToggle(lookedUpUser)}
                  >
                    {lookedUpUser.banned ? 'Unban from PFPs' : 'Ban from PFPs & Purge'}
                  </button>
                </div>

                <div>
                  <div className="pl-label" style={{ marginBottom: 6 }}>
                    Custom Badges {profile.permissions.manageAllBadges ? '(Owner: all badges)' : '(Mod: community badges)'}
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {ALL_LCC_BADGE_IDS.map((bid) => {
                      const def = LCC_BADGE_CATALOG[bid];
                      const active = lookedUpUser.badges.includes(bid);
                      const allowed = profile.permissions.manageAllBadges || MOD_ASSIGNABLE_SET.has(bid);
                      return (
                        <button
                          key={bid}
                          type="button"
                          className="pl-btn"
                          disabled={userBusy || !allowed}
                          onClick={() => void handleToggleUserBadge(lookedUpUser, bid)}
                          style={{
                            opacity: allowed ? 1 : 0.4,
                            background: active ? def.bg : undefined,
                            color: active ? def.fg : undefined,
                            borderColor: active ? def.border : undefined,
                          }}
                          title={allowed ? def.title : 'Owner only'}
                        >
                          {active ? '✓ ' : '+ '}
                          {def.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* PLUGIN TAKEDOWNS */}
        {subTab === 'plugins' && profile.permissions.revokePlugins && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <input
                type="text"
                className="pl-input"
                style={{ maxWidth: 220 }}
                value={revokePluginId}
                onChange={(e) => setRevokePluginId(e.target.value)}
                placeholder="Plugin ID (e.g. bad-plugin)"
              />
              <input
                type="text"
                className="pl-input"
                style={{ flex: 1, minWidth: 220 }}
                value={revokeReason}
                onChange={(e) => setRevokeReason(e.target.value)}
                placeholder="Reason for takedown"
              />
              <button
                type="button"
                className="pl-btn pl-btn-danger"
                onClick={() => void handleRevokePlugin(revokePluginId, revokeReason)}
              >
                Revoke Plugin
              </button>
            </div>

            {revokedPlugins.length === 0 ? (
              <div style={{ fontSize: 13, color: 'var(--c-font-dim)' }}>No live plugin takedowns active.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {revokedPlugins.map((rv) => (
                  <div
                    key={rv.id}
                    style={{
                      padding: 10,
                      borderRadius: 4,
                      border: '1px solid var(--c-border)',
                      background: 'var(--c-bg-mid)',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 10,
                      flexWrap: 'wrap',
                    }}
                  >
                    <div>
                      <strong>{rv.id}</strong> <span className="pl-badge">{rv.caseId}</span>
                      <div style={{ fontSize: 12, color: 'var(--c-font-dim)', marginTop: 2 }}>
                        {rv.reason} · by {rv.by || 'staff'}
                      </div>
                    </div>
                    {profile.permissions.unrevokePlugins && (
                      <button type="button" className="pl-btn" onClick={() => void handleUnrevokePlugin(rv.id)}>
                        Lift Takedown
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* STAFF ROLES (Owner only) */}
        {subTab === 'roles' && profile.permissions.manageRoles && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <form onSubmit={handleAssignRole} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <input
                type="text"
                className="pl-input"
                style={{ maxWidth: 240 }}
                value={roleUsername}
                onChange={(e) => setRoleUsername(e.target.value)}
                placeholder="Lichess username"
              />
              <select
                className="pl-select"
                style={{ maxWidth: 180 }}
                value={roleChoice}
                onChange={(e) => setRoleChoice(e.target.value as 'moderator' | 'helper' | 'user')}
              >
                <option value="moderator">Moderator (MOD tag + mod powers)</option>
                <option value="helper">Helper (Helper Reports + Discord perms)</option>
                <option value="user">Regular User (remove staff role)</option>
              </select>
              <button type="submit" className="pl-btn pl-btn-primary">
                Save Role
              </button>
            </form>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {staffMembers.map((m) => (
                <div
                  key={m.username}
                  style={{
                    padding: 10,
                    borderRadius: 4,
                    border: '1px solid var(--c-border)',
                    background: 'var(--c-bg-mid)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 10,
                  }}
                >
                  <div>
                    <strong>@{m.username}</strong>{' '}
                    <span className="pl-badge pl-badge-builtin">{m.role.toUpperCase()}</span>
                  </div>
                  {m.role !== 'owner' && (
                    <button
                      type="button"
                      className="pl-btn pl-btn-danger"
                      onClick={() => void staffBridge.setRole(m.username, 'user').then(() => loadRoles())}
                    >
                      Remove Role
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* AUDIT LOG */}
        {subTab === 'audit' && profile.permissions.viewAuditLog && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {auditEntries.length === 0 ? (
              <div style={{ fontSize: 13, color: 'var(--c-font-dim)' }}>No staff actions logged yet.</div>
            ) : (
              auditEntries.map((a) => (
                <div
                  key={a.id}
                  style={{
                    padding: '8px 12px',
                    borderRadius: 4,
                    border: '1px solid var(--c-border)',
                    background: 'var(--c-bg-mid)',
                    fontSize: 12.5,
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: 10,
                    flexWrap: 'wrap',
                  }}
                >
                  <span>
                    <strong>@{a.actor}</strong> ({a.actorRole}) → <code>{a.action}</code> on <strong>{a.target}</strong>
                    {a.detail ? ` — ${a.detail}` : ''}
                  </span>
                  <span style={{ color: 'var(--c-font-dim)' }}>{new Date(a.createdAt).toLocaleString()}</span>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
};
