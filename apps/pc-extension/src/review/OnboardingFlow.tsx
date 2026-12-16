import React, { useState } from 'react';
import { LANGUAGES, isLanguageCode, type LanguageCode, type ReviewMode } from '@lichessreview/review-core';
import type { TFunction } from '../i18n/useI18n';
import { IconKnight } from '../components/Icons';
import { markOnboarded, saveReviewSettings } from './reviewSettingsStore';

export const FIRST_RUN_GAME_COUNT = 10;

interface Props {
  t: TFunction;
  language: LanguageCode;
  setLanguage: (code: LanguageCode) => void;
  initialUsername: string;
  /** A game was opened directly (e.g. from Lichess): finish by reviewing it instead of a batch. */
  pendingGame: boolean;
  /** Saves the username; returns the cleaned name, or null with an error shown. */
  saveUsername: (raw: string) => string | null;
  usernameError: string;
  onFinish: (result: { username: string; reviewRecent: boolean }) => void;
}

export const OnboardingFlow: React.FC<Props> = ({
  t,
  language,
  setLanguage,
  initialUsername,
  pendingGame,
  saveUsername,
  usernameError,
  onFinish,
}) => {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [username, setUsername] = useState(initialUsername);
  const [savedName, setSavedName] = useState('');
  const [mode, setMode] = useState<ReviewMode>('elo-auto');
  const [elo, setElo] = useState(1200);
  const [localError, setLocalError] = useState('');

  const finish = (reviewRecent: boolean) => {
    saveReviewSettings({ mode, manualElo: elo });
    markOnboarded();
    onFinish({ username: savedName, reviewRecent });
  };

  const levelOption = (value: ReviewMode, title: string, desc: string, extra?: React.ReactNode) => (
    <label className={`op-level ${mode === value ? 'active' : ''}`}>
      <input type="radio" name="op-level" checked={mode === value} onChange={() => setMode(value)} />
      <span>
        <strong>{title}</strong>
        <span className="op-level-desc">{desc}</span>
        {extra}
      </span>
    </label>
  );

  return (
    <div className="li-panel op-onboard">
      <div className="op-onboard-head">
        <h2>
          <IconKnight size={20} /> {t('onboard.title')}
        </h2>
        <span className="op-step">{t('onboard.step', { n: step })}</span>
      </div>

      {step === 1 && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!username.trim()) {
              setLocalError(t('onboard.usernameRequired'));
              return;
            }
            const saved = saveUsername(username);
            if (!saved) return;
            setSavedName(saved);
            setLocalError('');
            setStep(2);
          }}
        >
          <p className="op-modal-help">{t('onboard.subtitle')}</p>
          <label className="op-field-label" htmlFor="op-lang">
            {t('onboard.language')}
          </label>
          <select
            id="op-lang"
            className="op-input"
            value={language}
            onChange={(e) => isLanguageCode(e.target.value) && setLanguage(e.target.value)}
          >
            {LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.name}
              </option>
            ))}
          </select>
          <label className="op-field-label" htmlFor="op-user">
            {t('onboard.usernameLabel')} <span style={{ color: 'var(--c-bad-text)' }}>*</span>
          </label>
          <input
            id="op-user"
            className="op-input"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="your_lichess_username"
            autoFocus
            autoComplete="username"
          />
          <p className="op-modal-help">{t('onboard.usernameHelp')}</p>
          {(localError || usernameError) && <div className="op-error">{localError || usernameError}</div>}
          <div className="op-modal-actions">
            <button type="submit" className="li-btn green">
              {t('onboard.next')}
            </button>
          </div>
        </form>
      )}

      {step === 2 && (
        <div>
          <h3 className="op-onboard-sub">{t('onboard.ratingTitle')}</h3>
          <p className="op-modal-help">{t('onboard.ratingHelp')}</p>
          <div className="op-levels">
            {levelOption('elo-auto', t('onboard.levelAuto'), t('onboard.levelAutoDesc'))}
            {levelOption(
              'elo-manual',
              t('onboard.levelManual'),
              t('onboard.levelManualDesc', { elo }),
              mode === 'elo-manual' && (
                <input
                  type="range"
                  min={400}
                  max={2400}
                  step={100}
                  value={elo}
                  onChange={(e) => setElo(Number(e.target.value))}
                  aria-label={t('onboard.levelManual')}
                  style={{ width: '100%', marginTop: 8 }}
                />
              )
            )}
            {levelOption('classic', t('onboard.levelClassic'), t('onboard.levelClassicDesc'))}
          </div>
          <div className="op-modal-actions">
            <button type="button" className="li-btn" onClick={() => setStep(1)}>
              {t('onboard.back')}
            </button>
            <span style={{ flex: 1 }} />
            {pendingGame ? (
              <button type="button" className="li-btn green" onClick={() => finish(false)}>
                {t('onboard.finish')}
              </button>
            ) : (
              <button type="button" className="li-btn green" onClick={() => setStep(3)}>
                {t('onboard.next')}
              </button>
            )}
          </div>
        </div>
      )}

      {step === 3 && (
        <div>
          <h3 className="op-onboard-sub">{t('onboard.firstTitle')}</h3>
          <p className="op-modal-help">{t('onboard.firstHelp', { count: FIRST_RUN_GAME_COUNT })}</p>
          <div className="op-modal-actions">
            <button type="button" className="li-btn" onClick={() => setStep(2)}>
              {t('onboard.back')}
            </button>
            <span style={{ flex: 1 }} />
            <button type="button" className="li-btn" onClick={() => finish(false)}>
              {t('onboard.skip')}
            </button>
            <button type="button" className="li-btn green" onClick={() => finish(true)}>
              {t('onboard.firstStart', { count: FIRST_RUN_GAME_COUNT })}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
