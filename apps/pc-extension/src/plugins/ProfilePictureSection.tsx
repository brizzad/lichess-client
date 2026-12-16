import React, { useRef, useState } from 'react';
import {
  DEFAULT_AVATAR_SERVICE_URL,
  LCC_BADGE_CATALOG,
  isSafeAvatarServiceUrl,
  sanitizeLccBadges,
  type AvatarSettings,
  type LccAccount,
  type LccBadgeId,
} from '@lichessreview/review-core';
import { Fold } from './Fold';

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

  const badgeChip = (id: LccBadgeId) => {
    const def = LCC_BADGE_CATALOG[id];
    return (
      <span
        key={id}
        className="pl-tag"
        title={`${def.title} — ${def.description}`}
        style={{ background: def.bg, color: def.fg, borderColor: def.border }}
      >
        {def.label}
      </span>
    );
  };

  const switchControl = (checked: boolean, onChange: (next: boolean) => void) => (
    <label className="pl-switch">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="pl-switch-track">
        <span className="pl-switch-thumb" />
      </span>
    </label>
  );

  return (
    <div>
      {isDesktop && (
        <div className="pl-setting-row">
          <div className="pl-avatar-block">
            <div className={`pl-avatar ${activeAvatarSrc ? 'set' : ''}`}>
              {activeAvatarSrc ? (
                <img src={activeAvatarSrc} alt={lccAccount ? `@${lccAccount.username} avatar` : 'Profile picture'} />
              ) : (
                <span>{lccAccount ? lccAccount.username.slice(0, 1).toUpperCase() : '?'}</span>
              )}
            </div>
            <div className="pl-setting-info">
              <div className="pl-setting-title">Profile picture</div>
              <div className="pl-setting-desc">
                {lccAccount ? 'Shown to other Outpost users on lichess.org.' : 'Sign in with Lichess to set one.'}
              </div>
            </div>
          </div>
          <div className="pl-row-btns">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              style={{ display: 'none' }}
              onChange={handleFileChange}
            />
            {lccAccount ? (
              <>
                <button type="button" className="pl-btn" disabled={busy} onClick={() => fileInputRef.current?.click()}>
                  {busy ? 'Uploading…' : activeAvatarSrc ? 'Change' : 'Upload'}
                </button>
                {activeAvatarSrc && (
                  <button type="button" className="pl-btn pl-btn-subtle" disabled={busy} onClick={handleRemove}>
                    Remove
                  </button>
                )}
              </>
            ) : (
              <button type="button" className="pl-btn pl-btn-primary" disabled={signingInLcc} onClick={onSignInLcc}>
                {signingInLcc ? 'Connecting…' : 'Sign in with Lichess'}
              </button>
            )}
          </div>
        </div>
      )}

      {localError && (
        <div className="pl-setting-desc" role="alert" style={{ color: 'var(--c-bad-text)', padding: '0 20px 10px' }}>
          {localError}
        </div>
      )}

      <div className="pl-setting-row">
        <div className="pl-setting-info">
          <div className="pl-setting-title">Show profile pictures</div>
          <div className="pl-setting-desc">Show pictures set by Outpost users on lichess.org.</div>
        </div>
        {switchControl(avatarSettings.enabled, (next) => void onUpdateAvatarSettings({ enabled: next }))}
      </div>

      <div className="pl-setting-row">
        <div className="pl-setting-info">
          <div className="pl-setting-title">Show community titles</div>
          <div className="pl-setting-desc pl-tag-preview">
            {lccAccount && userBadges.length > 0 ? (
              <>
                {lccAccount.title && <span className="pl-tag-title">{lccAccount.title}</span>}
                {userBadges.map(badgeChip)}
                <span className="pl-tag-name">{lccAccount.username}</span>
              </>
            ) : (
              <>
                <span>Tags like</span>
                {(['DEV', 'YT'] as const).map(badgeChip)}
                <span>next to usernames.</span>
              </>
            )}
          </div>
        </div>
        {switchControl(showBadges, (next) => void onUpdateAvatarSettings({ showBadges: next }))}
      </div>

      <div className="pl-setting-row pl-setting-row-fold">
        <Fold title="Advanced">
          <div className="pl-setting-row pl-setting-row-flat">
            <div className="pl-setting-info">
              <div className="pl-setting-title">Avatar server URL</div>
              <div className="pl-setting-desc">Server used to share profile pictures. Leave as is.</div>
            </div>
            <div className="pl-row-btns">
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
        </Fold>
      </div>
    </div>
  );
};
