import React, { useEffect, useMemo, useState } from 'react';
import {
  planGameGif,
  type GameReviewReport,
  type GifIconSide,
  type GifScope,
  type GifSpeed,
  type MessageKey,
  type MoveClassification,
} from '@lichessreview/review-core';
import type { TFunction } from '../i18n/useI18n';
import { IconDownload, IconFilm } from '../components/Icons';
import { recordActivity } from '../storage/reviewDb';
import { canShareFiles, deliverFile, isAndroidApp, renderGameGif } from './gameGifRenderer';

interface Props {
  username?: string;
  report: GameReviewReport;
  orientation: 'white' | 'black';
  classColors: Record<MoveClassification, { color: string; textColor?: string }>;
  t: TFunction;
  onClose: () => void;
}

const SIZES = [320, 480, 640] as const;

function formatBytes(n: number): string {
  return n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export const GifExportDialog: React.FC<Props> = ({ username, report, orientation, classColors, t, onClose }) => {
  const [scope, setScope] = useState<GifScope>('all');
  const [iconsFor, setIconsFor] = useState<GifIconSide>('mine');
  const [speed, setSpeed] = useState<GifSpeed>('normal');
  const [size, setSize] = useState<(typeof SIZES)[number]>(480);
  const [progress, setProgress] = useState<number | null>(null);
  const [result, setResult] = useState<{ blob: Blob; url: string } | null>(null);
  const [error, setError] = useState('');
  const android = isAndroidApp();
  const shareable = useMemo(() => canShareFiles(), []);

  useEffect(() => () => {
    if (result) URL.revokeObjectURL(result.url);
  }, [result]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && progress === null) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, progress]);

  const fileName = useMemo(() => {
    const safe = (s: string) => s.replace(/[^A-Za-z0-9_-]+/g, '').slice(0, 20) || 'player';
    return `outpost-${safe(report.white.name)}-vs-${safe(report.black.name)}.gif`;
  }, [report]);

  const create = async () => {
    setError('');
    setResult(null);
    setProgress(0);
    try {
      const frames = planGameGif(report, { scope, iconsFor, speed, orientation }, (cls) => t(`class.${cls}` as MessageKey));
      const top = orientation === 'white' ? report.black : report.white;
      const bottom = orientation === 'white' ? report.white : report.black;
      const blob = await renderGameGif({
        frames,
        orientation,
        players: { top, bottom },
        boardSize: size,
        watermark: t('gif.watermark'),
        classColors,
        onProgress: (f) => setProgress(f),
      });
      setResult({ blob, url: URL.createObjectURL(blob) });
      recordActivity('gif-export', { gameId: report.gameId, scope, frames: frames.length }, username);
    } catch (err) {
      setError(t('gif.failed', { error: err instanceof Error ? err.message : String(err) }));
    } finally {
      setProgress(null);
    }
  };

  const choice = <T extends string | number>(value: T, current: T, set: (v: T) => void, label: string) => (
    <button
      type="button"
      className={`mode-btn ${value === current ? 'active' : ''}`}
      onClick={() => set(value)}
      disabled={progress !== null}
    >
      {label}
    </button>
  );

  return (
    <div className="op-modal-backdrop" role="dialog" aria-modal="true" aria-label={t('gif.title')} onClick={() => progress === null && onClose()}>
      <div className="op-modal li-panel" onClick={(e) => e.stopPropagation()}>
        <h2 className="op-modal-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <IconFilm size={18} /> {t('gif.title')}
        </h2>
        <p className="op-modal-help">{t('gif.help')}</p>

        <div className="op-field">
          <span className="op-field-label">{t('gif.moves')}</span>
          <div className="op-choices">
            {choice<GifScope>('all', scope, setScope, t('gif.allMoves'))}
            {choice<GifScope>('key', scope, setScope, t('gif.keyMoments'))}
          </div>
        </div>
        <div className="op-field">
          <span className="op-field-label">{t('gif.icons')}</span>
          <div className="op-choices">
            {choice<GifIconSide>('mine', iconsFor, setIconsFor, t('gif.iconsMine'))}
            {choice<GifIconSide>('all', iconsFor, setIconsFor, t('gif.iconsAll'))}
          </div>
        </div>
        <div className="op-field">
          <span className="op-field-label">{t('gif.speed')}</span>
          <div className="op-choices">
            {choice<GifSpeed>('slow', speed, setSpeed, t('gif.slow'))}
            {choice<GifSpeed>('normal', speed, setSpeed, t('gif.normal'))}
            {choice<GifSpeed>('fast', speed, setSpeed, t('gif.fast'))}
          </div>
        </div>
        <div className="op-field">
          <span className="op-field-label">{t('gif.size')}</span>
          <div className="op-choices">
            {SIZES.map((s) => (
              <React.Fragment key={s}>{choice(s, size, setSize, `${s}px`)}</React.Fragment>
            ))}
          </div>
        </div>

        {result && (
          <div className="op-gif-preview">
            <img src={result.url} alt={t('gif.title')} />
            <div className="op-modal-help">{t('gif.ready', { size: formatBytes(result.blob.size) })}</div>
          </div>
        )}
        {error && <div className="op-error">{error}</div>}
        {progress !== null && (
          <div className="op-progress">
            <div className="op-progress-label">{t('gif.creating', { pct: Math.round(progress * 100) })}</div>
            <div className="op-progress-track">
              <div className="op-progress-fill" style={{ width: `${Math.round(progress * 100)}%` }} />
            </div>
          </div>
        )}

        <div className="op-modal-actions">
          <button type="button" className="li-btn" onClick={onClose} disabled={progress !== null}>
            {t('gif.close')}
          </button>
          {result ? (
            <>
              {!android && (
                <button type="button" className="li-btn" onClick={() => void deliverFile(result.blob, fileName, 'download')}>
                  <IconDownload size={13} /> {t('gif.download')}
                </button>
              )}
              {shareable && (
                <button type="button" className="li-btn green" onClick={() => void deliverFile(result.blob, fileName, 'share')}>
                  {t('gif.share')}
                </button>
              )}
              <button type="button" className="li-btn" onClick={() => void create()}>
                {t('gif.create')}
              </button>
            </>
          ) : (
            <button type="button" className="li-btn green" onClick={() => void create()} disabled={progress !== null}>
              {t('gif.create')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
