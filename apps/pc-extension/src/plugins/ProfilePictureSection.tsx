import React, { useRef, useState } from 'react';
import {
  ALL_LCC_BADGE_IDS,
  DEFAULT_AVATAR_SERVICE_URL,
  LCC_BADGE_CATALOG,
  isSafeAvatarServiceUrl,
  sanitizeLccBadges,
  type AvatarSettings,
  type LccAccount,
} from '@lichessreview/review-core';

export interface ProfilePictureSectionProps {
  isDesktop: boolean;
  lccAccount: LccAccount | null;
  signingInLcc: boolean;
  avatarSettings: AvatarSettings;
  onSignInLcc: () => void;
  onUploadAvatar: (dataUrl: string) => Promise<void>;
  onRemoveAvatar: () => Promise<void>;
  onUpdateAvatarSettings: (next: Partial<AvatarSettings>) => Promise<void>;
}

const TARGET_SIZE = 128;

/**
 * Center-crops and resizes an uploaded image file to a crisp 128x128 square WebP (or PNG fallback).
 */
async function processAvatarFileToDataUrl(file: File): Promise<string> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
    throw new Error('Please choose a PNG, JPEG, or WebP image.');
  }
  if (file.size > 8 * 1024 * 1024) {
    throw new Error('Source image is too large (max 8 MB before resize).');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode the selected image.'));
      el.src = objectUrl;
    });

    const side = Math.min(img.naturalWidth, img.naturalHeight);
    const sx = Math.floor((img.naturalWidth - side) / 2);
    const sy = Math.floor((img.naturalHeight - side) / 2);

    const canvas = document.createElement('canvas');
    canvas.width = TARGET_SIZE;
    canvas.height = TARGET_SIZE;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context is unavailable.');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, sx, sy, side, side, 0, 0, TARGET_SIZE, TARGET_SIZE);

    let dataUrl = canvas.toDataURL('image/webp', 0.86);
    if (!dataUrl.startsWith('data:image/webp')) {
      dataUrl = canvas.toDataURL('image/png');
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export const ProfilePictureSection: React.FC<ProfilePictureSectionProps> = ({
  isDesktop,
  lccAccount,
  signingInLcc,
  avatarSettings,
  onSignInLcc,
  onUploadAvatar,
  onRemoveAvatar,
  onUpdateAvatarSettings,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const urlSavedTimerRef = useRef<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [serviceUrlInput, setServiceUrlInput] = useState(avatarSettings.serviceUrl);
  const [urlSaved, setUrlSaved] = useState(false);

  React.useEffect(() => {
    setServiceUrlInput(avatarSettings.serviceUrl);
  }, [avatarSettings.serviceUrl]);

  React.useEffect(() => {
    return () => {
      if (urlSavedTimerRef.current !== null) {
        window.clearTimeout(urlSavedTimerRef.current);
      }
    };
  }, []);

  const activeAvatarSrc = lccAccount?.avatarUrl || lccAccount?.avatarDataUrl || '';
  const userBadges = sanitizeLccBadges(lccAccount?.badges ?? []);
  const showBadges = avatarSettings.showBadges !== false;

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setLocalError(null);
    setBusy(true);
    try {
      const dataUrl = await processAvatarFileToDataUrl(file);
      await onUploadAvatar(dataUrl);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Could not process image.');
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async () => {
    setLocalError(null);
    setBusy(true);
    try {
      await onRemoveAvatar();
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Could not remove avatar.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveServiceUrl = async () => {
    const trimmed = serviceUrlInput.trim().replace(/\/+$/, '');
    if (trimmed !== '' && !isSafeAvatarServiceUrl(trimmed)) {
      setLocalError('Avatar Server URL must use https:// (or http://127.0.0.1 for local testing).');
      return;
    }
    setLocalError(null);
    try {
      await onUpdateAvatarSettings({ serviceUrl: trimmed });
      setServiceUrlInput(trimmed);
      setUrlSaved(true);
      if (urlSavedTimerRef.current !== null) {
        window.clearTimeout(urlSavedTimerRef.current);
      }
      urlSavedTimerRef.current = window.setTimeout(() => {
        urlSavedTimerRef.current = null;
        setUrlSaved(false);
      }, 1800);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Could not save Avatar Server URL.');
    }
  };

  return (
    <div style={{ borderTop: '1px solid var(--c-border)', paddingTop: 18, marginTop: 18 }}>
      <div className="pl-setting-row" style={{ borderTop: 'none', paddingTop: 0 }}>
        <div className="pl-setting-info">
          <div className="pl-setting-title">Profile Picture (Lichess Client Account)</div>
          <div className="pl-setting-desc">
            Set a profile picture for your Lichess Client account. Other Lichess Client users will see it on{' '}
            <code>lichess.org</code> right where Lichess normally displays the little user status icon.
          </div>
        </div>
      </div>

      {isDesktop && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 16,
            flexWrap: 'wrap',
            padding: '14px 16px',
            borderRadius: 4,
            background: 'var(--c-bg-box, rgba(255,255,255,0.03))',
            border: '1px solid var(--c-border)',
            marginBottom: 14,
          }}
        >
          <div
            style={{
              width: 64,
              height: 64,
              borderRadius: '50%',
              overflow: 'hidden',
              background: '#262421',
              border: activeAvatarSrc ? '2px solid #629924' : '1px dashed var(--c-border)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            {activeAvatarSrc ? (
              <img
                src={activeAvatarSrc}
                alt={lccAccount ? `@${lccAccount.username} avatar` : 'Profile picture'}
                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
              />
            ) : (
              <span style={{ fontSize: 11, color: 'var(--c-font-dim)', textAlign: 'center', padding: 4 }}>
                No photo
              </span>
            )}
          </div>

          <div style={{ flex: 1, minWidth: 200 }}>
            {lccAccount ? (
              <>
                <div style={{ fontWeight: 600, color: 'var(--c-font-clearer)', marginBottom: 4 }}>
                  @{lccAccount.username}
                </div>
                <div
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    fontSize: 12.5,
                    padding: '4px 9px',
                    borderRadius: 3,
                    background: 'rgba(0,0,0,0.22)',
                    border: '1px solid var(--c-border)',
                    marginBottom: 8,
                  }}
                  title="Preview of how your name appears to other Lichess Client users"
                >
                  <span style={{ fontSize: 11, color: 'var(--c-font-dim)', marginRight: 2 }}>Preview:</span>
                  {activeAvatarSrc ? (
                    <img
                      src={activeAvatarSrc}
                      alt=""
                      style={{
                        width: 17,
                        height: 17,
                        borderRadius: '50%',
                        objectFit: 'cover',
                        boxShadow: '0 0 0 1.5px #629924',
                      }}
                    />
                  ) : (
                    <span
                      style={{
                        width: 9,
                        height: 9,
                        borderRadius: '50%',
                        background: '#629924',
                        display: 'inline-block',
                      }}
                    />
                  )}
                  {lccAccount.title && (
                    <span style={{ color: '#d59120', fontWeight: 700, fontSize: 12 }}>
                      {lccAccount.title}
                    </span>
                  )}
                  {showBadges &&
                    userBadges.map((id) => {
                      const def = LCC_BADGE_CATALOG[id];
                      return (
                        <span
                          key={id}
                          title={def.title}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            padding: '1px 5px',
                            borderRadius: 3,
                            fontSize: 10,
                            fontWeight: 700,
                            letterSpacing: '0.04em',
                            background: def.bg,
                            color: def.fg,
                            border: `1px solid ${def.border}`,
                          }}
                        >
                          {def.label}
                        </span>
                      );
                    })}
                  <span style={{ color: 'var(--c-font-clearer)', fontWeight: 600 }}>{lccAccount.username}</span>
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    style={{ display: 'none' }}
                    onChange={handleFileChange}
                  />
                  <button
                    type="button"
                    className="pl-btn pl-btn-primary"
                    disabled={busy}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    {busy ? 'Uploading...' : activeAvatarSrc ? 'Change Picture' : 'Upload Picture'}
                  </button>
                  {activeAvatarSrc && (
                    <button type="button" className="pl-btn" disabled={busy} onClick={handleRemove}>
                      Remove
                    </button>
                  )}
                </div>
              </>
            ) : (
              <div>
                <div style={{ fontSize: 13, color: 'var(--c-font-dim)', marginBottom: 8 }}>
                  Sign in with your Lichess account to upload a verified profile picture.
                </div>
                <button
                  type="button"
                  className="pl-btn pl-btn-primary"
                  disabled={signingInLcc}
                  onClick={onSignInLcc}
                >
                  {signingInLcc ? 'Connecting...' : 'Sign in with Lichess'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {localError && (
        <div style={{ color: '#e57373', fontSize: 12.5, marginBottom: 10 }}>{localError}</div>
      )}

      <div className="pl-setting-row">
        <div className="pl-setting-info">
          <div className="pl-setting-title">Show Lichess Client Profile Pictures</div>
          <div className="pl-setting-desc">
            Replace the default user icon on <code>lichess.org</code> with profile pictures set by Lichess Client users.
          </div>
        </div>
        <label className="pl-switch">
          <input
            type="checkbox"
            checked={avatarSettings.enabled}
            onChange={(e) => void onUpdateAvatarSettings({ enabled: e.target.checked })}
          />
          <span className="pl-switch-track">
            <span className="pl-switch-thumb" />
          </span>
        </label>
      </div>

      <div className="pl-setting-row">
        <div className="pl-setting-info">
          <div className="pl-setting-title">Show Custom Community Titles</div>
          <div className="pl-setting-desc">
            Display Lichess Client community titles (like <strong>DEV</strong>, <strong>YT</strong>,{' '}
            <strong>TW</strong>) next to usernames on <code>lichess.org</code>. Stacks cleanly with official Lichess
            chess titles (<code>GM</code>, <code>IM</code>, etc.) even with 3+ tags.
          </div>
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              flexWrap: 'wrap',
              marginTop: 8,
              padding: '5px 10px',
              borderRadius: 4,
              background: 'rgba(0,0,0,0.22)',
              border: '1px solid var(--c-border)',
              fontSize: 12.5,
            }}
          >
            <span style={{ fontSize: 11, color: 'var(--c-font-dim)', marginRight: 2 }}>Multi-tag example:</span>
            <span style={{ color: '#d59120', fontWeight: 700 }}>IM</span>
            {(['DEV', 'YT', 'TW'] as const).map((id) => {
              const def = LCC_BADGE_CATALOG[id];
              return (
                <span
                  key={id}
                  title={def.title}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    padding: '1px 5px',
                    borderRadius: 3,
                    fontSize: 10,
                    fontWeight: 700,
                    letterSpacing: '0.04em',
                    background: def.bg,
                    color: def.fg,
                    border: `1px solid ${def.border}`,
                  }}
                >
                  {def.label}
                </span>
              );
            })}
            <span style={{ color: 'var(--c-font-clearer)', fontWeight: 600 }}>ChessCreator</span>
          </div>
          <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginTop: 8 }}>
            {ALL_LCC_BADGE_IDS.map((id) => {
              const def = LCC_BADGE_CATALOG[id];
              return (
                <span
                  key={id}
                  title={`${def.title} — ${def.description}`}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    padding: '1px 5px',
                    borderRadius: 3,
                    fontSize: 10,
                    fontWeight: 700,
                    letterSpacing: '0.04em',
                    background: def.bg,
                    color: def.fg,
                    border: `1px solid ${def.border}`,
                  }}
                >
                  {def.label}
                </span>
              );
            })}
          </div>
        </div>
        <label className="pl-switch">
          <input
            type="checkbox"
            checked={showBadges}
            onChange={(e) => void onUpdateAvatarSettings({ showBadges: e.target.checked })}
          />
          <span className="pl-switch-track">
            <span className="pl-switch-thumb" />
          </span>
        </label>
      </div>

      <div className="pl-setting-row">
        <div className="pl-setting-info">
          <div className="pl-setting-title">Avatar Server URL</div>
          <div className="pl-setting-desc">
            Cloudflare Worker endpoint (see <code>services/avatar-worker</code>) used to sync profile pictures between
            Lichess Client users.
          </div>
        </div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
          <input
            type="url"
            className="pl-input"
            style={{ width: 270 }}
            value={serviceUrlInput}
            placeholder={DEFAULT_AVATAR_SERVICE_URL}
            onChange={(e) => setServiceUrlInput(e.target.value)}
          />
          <button type="button" className="pl-btn" onClick={() => void handleSaveServiceUrl()}>
            {urlSaved ? 'Saved' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  );
};
