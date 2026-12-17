import React from 'react';
import { IconX } from '../../components/Icons';
import type { SetState } from './reviewTypes';

export interface ShortcutsOverlayProps {
  setShowShortcuts: SetState<boolean>;
}

/** Keyboard & mouse shortcuts popover (toggled with "?"). */
export const ShortcutsOverlay: React.FC<ShortcutsOverlayProps> = (p) => {
  const {
    setShowShortcuts,
  } = p;
  return (
    <div className="shortcuts-backdrop" onClick={() => setShowShortcuts(false)}>
      <div className="shortcuts-popover" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <strong style={{ fontSize: 15, color: 'var(--c-font-clearer)' }}>Keyboard & Mouse Shortcuts</strong>
          <button type="button" className="li-btn" style={{ padding: '3px 8px' }} onClick={() => setShowShortcuts(false)}>
            <IconX size={12} />
          </button>
        </div>
        <div className="shortcuts-grid">
          <span><kbd>←</kbd> / <kbd>→</kbd> or Mouse Wheel</span><span>Previous / Next Move</span>
          <span><kbd>Home</kbd> / <kbd>End</kbd></span><span>First / Last Move</span>
          <span><kbd>Space</kbd></span><span>Auto-Play / Pause</span>
          <span><kbd>K</kbd></span><span>Next Key Moment</span>
          <span><kbd>R</kbd></span><span>Retry Current Move</span>
          <span><kbd>E</kbd></span><span>Explain Best Move</span>
          <span><kbd>B</kbd></span><span>Toggle Best-Move Arrow</span>
          <span><kbd>F</kbd></span><span>Flip Board</span>
          <span><kbd>V</kbd></span><span>Toggle Coach Voice (TTS)</span>
          <span><kbd>Esc</kbd></span><span>Exit Bot / Explain / Explore</span>
        </div>
      </div>
    </div>
  );
};
