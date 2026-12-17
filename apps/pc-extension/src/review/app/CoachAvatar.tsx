import React from 'react';

export const CoachAvatar: React.FC<{ accentColor?: string; speaking?: boolean }> = ({
  accentColor,
  speaking,
}) => (
  <div
    className={`coach-avatar${speaking ? ' speaking' : ''}`}
    style={accentColor ? { borderColor: accentColor } : undefined}
    title={speaking ? 'Coach speaking...' : 'Game Review Coach'}
  >
    <svg width="28" height="28" viewBox="0 0 24 24" fill="none">
      <path
        d="M12 3L9 7H7l1 4-2 2v3h12v-3l-2-2 1-4h-2l-3-4z"
        style={{ fill: 'var(--c-font-clear)' }}
      />
      <rect x="6" y="18" width="12" height="3" rx="1" fill={accentColor || 'var(--c-good)'} />
    </svg>
  </div>
);
