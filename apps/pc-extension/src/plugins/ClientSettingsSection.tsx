import React from 'react';
import {
  LANGUAGES,
  isLanguageCode,
  setInstallCountingEnabled,
  type AvatarSettings,
  type ExplanationStyle,
  type LccAccount,
  type ReviewMode,
} from '@lichessreview/review-core';
import { IconCheck } from '../components/Icons';
import type { useI18n } from '../i18n/useI18n';
import type { ClientSettings } from './clientSettings';
import type { DesktopPluginsBridge, SetBanner } from './pluginsTypes';
import { ProfilePictureSection } from './ProfilePictureSection';
import { sliderSwitch } from './sliderSwitch';
import SpotifySettings from './SpotifySettings';
import VoiceChatSettings from './VoiceChatSettings';

type I18n = ReturnType<typeof useI18n>;

export interface ClientSettingsSectionProps {
  tr: I18n['t'];
  language: I18n['language'];
  setLanguage: I18n['setLanguage'];
  bridge: DesktopPluginsBridge | undefined;
  isDesktop: boolean;
  settingsSaved: boolean;
  clientSettings: ClientSettings;
  updateClientSettings: (patch: Partial<ClientSettings>) => void;
  countInstalls: boolean;
  setCountInstalls: (next: boolean) => void;
  lccAccount: LccAccount | null;
  setLccAccount: (account: LccAccount) => void;
  signingInLcc: boolean;
  onSignInLcc: () => Promise<void>;
  avatarSettings: AvatarSettings;
  setAvatarSettings: (settings: AvatarSettings) => void;
  setBanner: SetBanner;
}

/** "Client Settings" section: language, counts, Game Review, voice & music and profile picture. */
export const ClientSettingsSection: React.FC<ClientSettingsSectionProps> = ({
  tr,
  language,
  setLanguage,
  bridge,
  isDesktop,
  settingsSaved,
  clientSettings,
  updateClientSettings,
  countInstalls,
  setCountInstalls,
  lccAccount,
  setLccAccount,
  signingInLcc,
  onSignInLcc: handleSignInLcc,
  avatarSettings,
  setAvatarSettings,
  setBanner,
}) => {
  const handleUploadAvatar = async (dataUrl: string) => {
    if (!bridge?.setLccAvatar) return;
    const res = await bridge.setLccAvatar(dataUrl);
    if (!res.ok) {
      setBanner({ kind: 'error', text: res.error || 'Failed to upload profile picture.' });
      return;
    }
    if (res.account) setLccAccount(res.account);
    if (res.syncedToServer) {
      setBanner({
        kind: 'success',
        text: 'Profile picture updated! Other Outpost users will now see it on lichess.org.',
      });
    } else {
      setBanner({
        kind: 'info',
        text: res.warning || 'Profile picture saved locally.',
      });
    }
  };

  const handleRemoveAvatar = async () => {
    if (!bridge?.removeLccAvatar) return;
    const res = await bridge.removeLccAvatar();
    if (!res.ok) {
      setBanner({ kind: 'error', text: res.error || 'Failed to remove profile picture.' });
      return;
    }
    if (res.account) setLccAccount(res.account);
    setBanner({ kind: 'info', text: 'Profile picture removed.' });
  };

  const handleUpdateAvatarSettings = async (partial: Partial<AvatarSettings>) => {
    const merged: AvatarSettings = {
      enabled: typeof partial.enabled === 'boolean' ? partial.enabled : avatarSettings.enabled,
      showBadges:
        typeof partial.showBadges === 'boolean'
          ? partial.showBadges
          : avatarSettings.showBadges !== false,
      serviceUrl: typeof partial.serviceUrl === 'string' ? partial.serviceUrl : avatarSettings.serviceUrl,
    };
    setAvatarSettings(merged);
    try {
      window.localStorage.setItem('lichessclient.avatarSettings.v1', JSON.stringify(merged));
    } catch {
      // ignore
    }
    if (bridge?.setAvatarSettings) {
      const updated = await bridge.setAvatarSettings(merged);
      setAvatarSettings(updated);
    } else if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      chrome.storage.local.set({ lccAvatarSettings: merged });
    }
  };

  return (
    <div>
      <div className="pl-box-top">
        <h1 className="pl-box-title">Client Settings</h1>
        {settingsSaved && (
          <span className="pl-saved">
            <IconCheck size={12} /> Saved
          </span>
        )}
      </div>

      <h2 className="pl-setting-group">General</h2>
      <div className="pl-setting-row">
        <div className="pl-setting-info">
          <div className="pl-setting-title">{tr('settings.language')}</div>
          <div className="pl-setting-desc">{tr('settings.languageHelp')}</div>
        </div>
        <select
          className="pl-select pl-select-auto"
          value={language}
          onChange={(e) => isLanguageCode(e.target.value) && setLanguage(e.target.value)}
        >
          {LANGUAGES.map((l) => (
            <option key={l.code} value={l.code}>
              {l.name}
            </option>
          ))}
        </select>
      </div>

      <div className="pl-setting-row">
        <div className="pl-setting-info">
          <div className="pl-setting-title">{tr('settings.shareCounts')}</div>
          <div className="pl-setting-desc">{tr('settings.shareCountsHelp')}</div>
        </div>
        {sliderSwitch(countInstalls, (next) => {
          setInstallCountingEnabled(next);
          setCountInstalls(next);
        })}
      </div>

      <h2 className="pl-setting-group">Game Review</h2>
      <div className="pl-setting-row">
        <div className="pl-setting-info">
          <div className="pl-setting-title">Grading</div>
          <div className="pl-setting-desc">How strictly moves are graded.</div>
        </div>
        <select
          className="pl-select pl-select-auto"
          value={clientSettings.reviewMode}
          onChange={(e) => updateClientSettings({ reviewMode: e.target.value as ReviewMode })}
        >
          <option value="classic">Classic (strict engine grading)</option>
          <option value="elo-auto">Reasonable for Elo (auto)</option>
          <option value="elo-manual">Reasonable for Elo (manual)</option>
        </select>
      </div>

      <div className="pl-setting-row">
        <div className="pl-setting-info">
          <div className="pl-setting-title">Explanations</div>
          <div className="pl-setting-desc">How much the coach says about each move.</div>
        </div>
        <select
          className="pl-select pl-select-auto"
          value={clientSettings.explanationStyle}
          onChange={(e) => updateClientSettings({ explanationStyle: e.target.value as ExplanationStyle })}
        >
          <option value="detailed">Detailed</option>
          <option value="simple">Simple</option>
        </select>
      </div>

      {!isDesktop && typeof chrome !== 'undefined' && chrome.storage?.sync && (
        <div className="pl-setting-row">
          <div className="pl-setting-info">
            <div className="pl-setting-title">Open automatically</div>
            <div className="pl-setting-desc">Open Game Review in a new tab when a game ends.</div>
          </div>
          {sliderSwitch(clientSettings.autoOpenReview, (next) => updateClientSettings({ autoOpenReview: next }))}
        </div>
      )}

      <h2 className="pl-setting-group">Voice &amp; music</h2>
      <VoiceChatSettings />
      <SpotifySettings />

      <h2 className="pl-setting-group">Profile</h2>
      <ProfilePictureSection
        isDesktop={isDesktop}
        lccAccount={lccAccount}
        signingInLcc={signingInLcc}
        avatarSettings={avatarSettings}
        onSignInLcc={() => void handleSignInLcc()}
        onUploadAvatar={handleUploadAvatar}
        onRemoveAvatar={handleRemoveAvatar}
        onUpdateAvatarSettings={handleUpdateAvatarSettings}
      />
    </div>
  );
};
