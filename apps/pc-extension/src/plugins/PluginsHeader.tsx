import React from 'react';
import type { LccAccount } from '@lichessreview/review-core';
import { IconArrowLeft, IconKnight } from '../components/Icons';
import type { ActiveSection, DesktopBridge } from './pluginsTypes';

export interface PluginsHeaderProps {
  desktop: DesktopBridge | undefined;
  isDesktop: boolean;
  lccAccount: LccAccount | null;
  signingInLcc: boolean;
  onSignInLcc: () => void;
  onSignOutLcc: () => void;
  setActiveSection: (section: ActiveSection) => void;
}

/** Top bar: brand, back-to-Lichess link and the LCC account (desktop). */
export const PluginsHeader: React.FC<PluginsHeaderProps> = ({
  desktop,
  isDesktop,
  lccAccount,
  signingInLcc,
  onSignInLcc: handleSignInLcc,
  onSignOutLcc: handleSignOutLcc,
  setActiveSection,
}) => (
  <header className="pl-header">
    <div className="pl-header-left">
      <span className="pl-brand">
        <IconKnight size={24} />
        <span>outpost</span>
      </span>
      {desktop?.backToLichess && (
        <button
          type="button"
          className="pl-header-link"
          onClick={() => desktop.backToLichess?.()}
          title="Return to Lichess (Alt+B)"
        >
          <IconArrowLeft size={13} /> Lichess
        </button>
      )}
    </div>

    <div className="pl-header-right">
      {isDesktop &&
        (lccAccount ? (
          <span
            className="pl-account"
            title={`Signed in via Lichess (${lccAccount.url})`}
          >
            {(lccAccount.avatarUrl || lccAccount.avatarDataUrl) && (
              <img
                src={lccAccount.avatarUrl || lccAccount.avatarDataUrl}
                alt=""
                className="pl-account-avatar"
                onClick={() => setActiveSection('settings')}
              />
            )}
            <span>{lccAccount.username}</span>
            <button type="button" className="pl-link-btn pl-account-out" onClick={handleSignOutLcc}>
              Sign out
            </button>
          </span>
        ) : (
          <button type="button" className="pl-btn" disabled={signingInLcc} onClick={handleSignInLcc}>
            {signingInLcc ? 'Connecting…' : 'Sign in with Lichess'}
          </button>
        ))}
    </div>
  </header>
);
