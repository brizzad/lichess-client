import React from 'react';
import type { GameArcType, MoveClassification } from '@lichessreview/review-core';

interface IconProps {
  size?: number;
  className?: string;
  style?: React.CSSProperties;
}

const BaseSvg: React.FC<IconProps & { children: React.ReactNode }> = ({
  size = 14,
  className,
  style,
  children,
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    style={{ display: 'inline-block', verticalAlign: '-0.18em', flexShrink: 0, ...style }}
    aria-hidden="true"
  >
    {children}
  </svg>
);

export const IconKnight: React.FC<IconProps> = ({ size = 18, className, style }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 50 50"
    fill="currentColor"
    stroke="currentColor"
    strokeLinejoin="round"
    className={className}
    style={{ display: 'inline-block', verticalAlign: '-0.16em', flexShrink: 0, ...style }}
    aria-hidden="true"
  >
    <path d="M38.956.5c-3.53.418-6.452.902-9.286 2.984C5.534 1.786-.692 18.533.68 29.364 3.493 50.214 31.918 55.785 41.329 41.7c-7.444 7.696-19.276 8.752-28.323 3.084S-.506 27.392 4.683 17.567C9.873 7.742 18.996 4.535 29.03 6.405c2.43-1.418 5.225-3.22 7.655-3.187l-1.694 4.86 12.752 21.37c-.439 5.654-5.459 6.112-5.459 6.112-.574-1.47-1.634-2.942-4.842-6.036-3.207-3.094-17.465-10.177-15.788-16.207-2.001 6.967 10.311 14.152 14.04 17.663 3.73 3.51 5.426 6.04 5.795 6.756 0 0 9.392-2.504 7.838-8.927L37.4 7.171z" />
  </svg>
);

export const IconStar: React.FC<IconProps> = (props) => (
  <BaseSvg {...props}>
    <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
  </BaseSvg>
);

export const IconBook: React.FC<IconProps> = (props) => (
  <BaseSvg {...props}>
    <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
    <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
  </BaseSvg>
);

export const IconCheck: React.FC<IconProps> = (props) => (
  <BaseSvg {...props}>
    <polyline points="20 6 9 17 4 12" />
  </BaseSvg>
);

export const IconX: React.FC<IconProps> = (props) => (
  <BaseSvg {...props}>
    <line x1="18" y1="6" x2="6" y2="18" />
    <line x1="6" y1="6" x2="18" y2="18" />
  </BaseSvg>
);

export const IconBolt: React.FC<IconProps> = (props) => (
  <BaseSvg {...props}>
    <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
  </BaseSvg>
);

export const IconLightbulb: React.FC<IconProps> = (props) => (
  <BaseSvg {...props}>
    <path d="M9 18h6" />
    <path d="M10 22h4" />
    <path d="M15.09 14c.18-.98.65-1.74 1.41-2.5A4.65 4.65 0 0 0 18 8 6 6 0 0 0 6 8c0 1 .23 2.23 1.5 3.5A4.61 4.61 0 0 1 8.91 14" />
  </BaseSvg>
);

export const IconCompass: React.FC<IconProps> = (props) => (
  <BaseSvg {...props}>
    <circle cx="12" cy="12" r="10" />
    <polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76" />
  </BaseSvg>
);

export const IconMessage: React.FC<IconProps> = (props) => (
  <BaseSvg {...props}>
    <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
  </BaseSvg>
);

export const IconFlame: React.FC<IconProps> = (props) => (
  <BaseSvg {...props}>
    <path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z" />
  </BaseSvg>
);

export const IconTarget: React.FC<IconProps> = (props) => (
  <BaseSvg {...props}>
    <circle cx="12" cy="12" r="10" />
    <circle cx="12" cy="12" r="6" />
    <circle cx="12" cy="12" r="2" />
  </BaseSvg>
);

export const IconEye: React.FC<IconProps> = (props) => (
  <BaseSvg {...props}>
    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
    <circle cx="12" cy="12" r="3" />
  </BaseSvg>
);

export const IconEyeOff: React.FC<IconProps> = (props) => (
  <BaseSvg {...props}>
    <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
    <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
    <line x1="1" y1="1" x2="23" y2="23" />
  </BaseSvg>
);

export const IconVolume: React.FC<IconProps> = (props) => (
  <BaseSvg {...props}>
    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
    <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
    <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
  </BaseSvg>
);

export const IconVolumeOff: React.FC<IconProps> = (props) => (
  <BaseSvg {...props}>
    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
    <line x1="23" y1="9" x2="17" y2="15" />
    <line x1="17" y1="9" x2="23" y2="15" />
  </BaseSvg>
);

export const IconCopy: React.FC<IconProps> = (props) => (
  <BaseSvg {...props}>
    <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
  </BaseSvg>
);

export const IconPlay: React.FC<IconProps> = (props) => (
  <BaseSvg {...props}>
    <polygon points="5 3 19 12 5 21 5 3" />
  </BaseSvg>
);

export const IconPause: React.FC<IconProps> = (props) => (
  <BaseSvg {...props}>
    <rect x="6" y="4" width="4" height="16" />
    <rect x="14" y="4" width="4" height="16" />
  </BaseSvg>
);

export const IconSkipBack: React.FC<IconProps> = (props) => (
  <BaseSvg {...props}>
    <polygon points="19 20 9 12 19 4 19 20" />
    <line x1="5" y1="19" x2="5" y2="5" />
  </BaseSvg>
);

export const IconSkipForward: React.FC<IconProps> = (props) => (
  <BaseSvg {...props}>
    <polygon points="5 4 15 12 5 20 5 4" />
    <line x1="19" y1="5" x2="19" y2="19" />
  </BaseSvg>
);

export const IconRefresh: React.FC<IconProps> = (props) => (
  <BaseSvg {...props}>
    <polyline points="23 4 23 10 17 10" />
    <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
  </BaseSvg>
);

export const IconSearch: React.FC<IconProps> = (props) => (
  <BaseSvg {...props}>
    <circle cx="11" cy="11" r="8" />
    <line x1="21" y1="21" x2="16.65" y2="16.65" />
  </BaseSvg>
);

export const IconClock: React.FC<IconProps> = (props) => (
  <BaseSvg {...props}>
    <circle cx="12" cy="12" r="10" />
    <polyline points="12 6 12 12 16 14" />
  </BaseSvg>
);

export const IconTrendingUp: React.FC<IconProps> = (props) => (
  <BaseSvg {...props}>
    <polyline points="23 6 13.5 15.5 8.5 10.5 1 18" />
    <polyline points="17 6 23 6 23 12" />
  </BaseSvg>
);

export const IconGrid: React.FC<IconProps> = (props) => (
  <BaseSvg {...props}>
    <rect x="3" y="3" width="7" height="7" />
    <rect x="14" y="3" width="7" height="7" />
    <rect x="14" y="14" width="7" height="7" />
    <rect x="3" y="14" width="7" height="7" />
  </BaseSvg>
);

export const IconTrophy: React.FC<IconProps> = (props) => (
  <BaseSvg {...props}>
    <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6" />
    <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18" />
    <path d="M4 22h16" />
    <path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22" />
    <path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22" />
    <path d="M18 2H6v7a6 6 0 0 0 12 0V2Z" />
  </BaseSvg>
);

export const IconBarChart: React.FC<IconProps> = (props) => (
  <BaseSvg {...props}>
    <line x1="18" y1="20" x2="18" y2="10" />
    <line x1="12" y1="20" x2="12" y2="4" />
    <line x1="6" y1="20" x2="6" y2="14" />
  </BaseSvg>
);

export const IconAlertTriangle: React.FC<IconProps> = (props) => (
  <BaseSvg {...props}>
    <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
    <line x1="12" y1="9" x2="12" y2="13" />
    <line x1="12" y1="17" x2="12.01" y2="17" />
  </BaseSvg>
);

export const IconActivity: React.FC<IconProps> = (props) => (
  <BaseSvg {...props}>
    <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
  </BaseSvg>
);

export const IconCrown: React.FC<IconProps> = (props) => (
  <BaseSvg {...props}>
    <path d="M2 4l3 12h14l3-12-6 7-4-7-4 7-6-7zm3 16h14" />
  </BaseSvg>
);

export const IconShield: React.FC<IconProps> = (props) => (
  <BaseSvg {...props}>
    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
  </BaseSvg>
);

export const IconSliders: React.FC<IconProps> = (props) => (
  <BaseSvg {...props}>
    <line x1="4" y1="21" x2="4" y2="14" />
    <line x1="4" y1="10" x2="4" y2="3" />
    <line x1="12" y1="21" x2="12" y2="12" />
    <line x1="12" y1="8" x2="12" y2="3" />
    <line x1="20" y1="21" x2="20" y2="16" />
    <line x1="20" y1="12" x2="20" y2="3" />
    <line x1="1" y1="14" x2="7" y2="14" />
    <line x1="9" y1="8" x2="15" y2="8" />
    <line x1="17" y1="16" x2="23" y2="16" />
  </BaseSvg>
);

export const IconFilm: React.FC<IconProps> = (props) => (
  <BaseSvg {...props}>
    <rect x="2" y="3" width="20" height="18" rx="2" />
    <path d="M7 3v18M17 3v18M2 8h5M2 16h5M17 8h5M17 16h5" />
  </BaseSvg>
);

export const IconHeart: React.FC<IconProps & { filled?: boolean }> = ({ filled, ...props }) => (
  <BaseSvg {...props}>
    <path
      fill={filled ? 'currentColor' : 'none'}
      d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78L12 21.23l8.84-8.84a5.5 5.5 0 0 0 0-7.78z"
    />
  </BaseSvg>
);

export const IconPencil: React.FC<IconProps> = (props) => (
  <BaseSvg {...props}>
    <path d="M12 20h9" />
    <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z" />
  </BaseSvg>
);

export const IconUpload: React.FC<IconProps> = (props) => (
  <BaseSvg {...props}>
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    <polyline points="17 8 12 3 7 8" />
    <line x1="12" y1="3" x2="12" y2="15" />
  </BaseSvg>
);

export const IconDownload: React.FC<IconProps> = (props) => (
  <BaseSvg {...props}>
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    <polyline points="7 10 12 15 17 10" />
    <line x1="12" y1="15" x2="12" y2="3" />
  </BaseSvg>
);

export const IconPlus: React.FC<IconProps> = (props) => (
  <BaseSvg {...props}>
    <line x1="12" y1="5" x2="12" y2="19" />
    <line x1="5" y1="12" x2="19" y2="12" />
  </BaseSvg>
);

export const IconArrowLeft: React.FC<IconProps> = (props) => (
  <BaseSvg {...props}>
    <line x1="19" y1="12" x2="5" y2="12" />
    <polyline points="12 19 5 12 12 5" />
  </BaseSvg>
);

export const IconChevronDown: React.FC<IconProps> = (props) => (
  <BaseSvg {...props}>
    <polyline points="6 9 12 15 18 9" />
  </BaseSvg>
);

export const IconPalette: React.FC<IconProps> = (props) => (
  <BaseSvg {...props}>
    <path d="M12 22a10 10 0 1 1 10-10c0 2.76-2.24 4-4 4h-1.5a1.5 1.5 0 0 0-1.06 2.56A1.5 1.5 0 0 1 14.5 21 9.9 9.9 0 0 1 12 22z" />
    <circle cx="7.5" cy="10.5" r="1" />
    <circle cx="12" cy="7" r="1" />
    <circle cx="16.5" cy="10.5" r="1" />
  </BaseSvg>
);

export const IconSettings: React.FC<IconProps> = (props) => (
  <BaseSvg {...props}>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68 1.65 1.65 0 0 0 10 3.17V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
  </BaseSvg>
);

export const IconKeyboard: React.FC<IconProps> = (props) => (
  <BaseSvg {...props}>
    <rect x="2" y="6" width="20" height="12" rx="2" />
    <path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10" />
  </BaseSvg>
);

export const GameArcIcon: React.FC<IconProps & { arc: GameArcType }> = ({ arc, ...props }) => {
  switch (arc) {
    case 'wild_rollercoaster':
      return <IconActivity {...props} />;
    case 'epic_comeback':
      return <IconTrendingUp {...props} />;
    case 'clean_domination':
      return <IconCrown {...props} />;
    case 'heartbreaking_throw':
      return <IconShield {...props} />;
    case 'nail_biter':
      return <IconTarget {...props} />;
    default:
      return <IconCompass {...props} />;
  }
};

export const ClassSymbolIcon: React.FC<{ cls: MoveClassification; size?: number }> = ({
  cls,
  size = 11,
}) => {
  switch (cls) {
    case 'best':
      return <IconStar size={size} />;
    case 'excellent':
    case 'solid_missed_line':
      return <IconCheck size={size} />;
    case 'book':
      return <IconBook size={size} />;
    case 'miss':
      return <IconX size={size} />;
    case 'brilliant':
      return <>!!</>;
    case 'great':
      return <>!</>;
    case 'good':
      return <>•</>;
    case 'forced':
      return <>→</>;
    case 'inaccuracy':
      return <>?!</>;
    case 'mistake':
      return <>?</>;
    case 'blunder':
      return <>??</>;
  }
};
