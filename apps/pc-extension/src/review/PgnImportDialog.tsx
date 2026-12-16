import React, { useEffect, useRef, useState } from 'react';
import type { TFunction } from '../i18n/useI18n';
import { IconUpload } from '../components/Icons';

export type PgnSide = 'auto' | 'white' | 'black';

interface Props {
  initialText?: string;
  error?: string;
  t: TFunction;
  onSubmit: (pgn: string, side: PgnSide) => void;
  onClose: () => void;
}

export const PgnImportDialog: React.FC<Props> = ({ initialText = '', error, t, onSubmit, onClose }) => {
  const [text, setText] = useState(initialText);
  const [side, setSide] = useState<PgnSide>('auto');
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const openFile = async (file: File | undefined) => {
    if (!file || file.size > 2 * 1024 * 1024) return;
    setText(await file.text());
  };

  return (
    <div className="op-modal-backdrop" role="dialog" aria-modal="true" aria-label={t('import.pgnTitle')} onClick={onClose}>
      <form
        className="op-modal li-panel"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) onSubmit(text, side);
        }}
      >
        <h2 className="op-modal-title">{t('import.pgnTitle')}</h2>
        <p className="op-modal-help">{t('import.pgnHelp')}</p>
        <textarea
          className="op-textarea"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t('import.pgnPlaceholder')}
          rows={10}
          autoFocus
          spellCheck={false}
        />
        <div className="op-field">
          <span className="op-field-label">{t('import.side')}</span>
          <div className="op-choices">
            {(['auto', 'white', 'black'] as const).map((s) => (
              <button key={s} type="button" className={`mode-btn ${side === s ? 'active' : ''}`} onClick={() => setSide(s)}>
                {s === 'auto' ? t('import.sideAuto') : s === 'white' ? t('import.white') : t('import.black')}
              </button>
            ))}
          </div>
        </div>
        {error && <div className="op-error">{error}</div>}
        <div className="op-modal-actions">
          <input
            ref={fileRef}
            type="file"
            accept=".pgn,application/x-chess-pgn,text/plain"
            style={{ display: 'none' }}
            onChange={(e) => void openFile(e.target.files?.[0])}
          />
          <button type="button" className="li-btn" onClick={() => fileRef.current?.click()}>
            <IconUpload size={13} /> {t('import.openFile')}
          </button>
          <span style={{ flex: 1 }} />
          <button type="button" className="li-btn" onClick={onClose}>
            {t('import.cancel')}
          </button>
          <button type="submit" className="li-btn green" disabled={!text.trim()}>
            {t('import.review')}
          </button>
        </div>
      </form>
    </div>
  );
};
