import React, { useEffect, useRef, useState } from 'react';
import { IconCheck, IconChevronDown } from '../components/Icons';

/**
 * Small Lichess-style dropdown (like the analysis board's hamburger menu):
 * one quiet trigger button, a popover with toggles / actions underneath.
 * Closes on outside click and Escape.
 */
export const PopMenu: React.FC<{
  label: React.ReactNode;
  title: string;
  /** Extra classes for the trigger button (defaults to the muted icon-button look). */
  buttonClassName?: string;
  align?: 'left' | 'right';
  /** Open upwards (for menus at the bottom of a panel). */
  up?: boolean;
  children: React.ReactNode | ((close: () => void) => React.ReactNode);
}> = ({ label, title, buttonClassName = 'icon-btn', align = 'right', up = false, children }) => {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  const close = () => setOpen(false);

  return (
    <div className="pop-menu" ref={ref}>
      <button
        type="button"
        className={`${buttonClassName}${open ? ' open' : ''}`}
        title={title}
        aria-label={title}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        {label}
      </button>
      {open && (
        <div className={`pop-menu-panel ${align}${up ? ' up' : ''}`} role="menu">
          {typeof children === 'function' ? children(close) : children}
        </div>
      )}
    </div>
  );
};

/** A row in a PopMenu. Pass `checked` for toggles (shows a check mark, keeps the menu open). */
export const PopMenuItem: React.FC<{
  icon?: React.ReactNode;
  label: React.ReactNode;
  hint?: React.ReactNode;
  title?: string;
  checked?: boolean;
  /** Toggle is shown as "auto" (on for this move only). */
  auto?: boolean;
  disabled?: boolean;
  onClick: () => void;
}> = ({ icon, label, hint, title, checked, auto, disabled, onClick }) => (
  <button
    type="button"
    role={checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
    aria-checked={checked}
    className={`pop-menu-item${checked ? ' checked' : ''}${auto && !checked ? ' auto' : ''}`}
    title={title}
    disabled={disabled}
    onClick={onClick}
  >
    <span className="pop-menu-icon">{icon}</span>
    <span className="pop-menu-label">{label}</span>
    {hint && <span className="pop-menu-hint">{hint}</span>}
    {checked !== undefined && (
      <span className="pop-menu-check">{checked ? <IconCheck size={13} /> : auto ? 'auto' : null}</span>
    )}
  </button>
);

/** Left / right chevrons (rotated IconChevronDown) for prev / next buttons. */
export const ChevronLeft: React.FC<{ size?: number }> = ({ size = 14 }) => (
  <IconChevronDown size={size} style={{ transform: 'rotate(90deg)' }} />
);
export const ChevronRight: React.FC<{ size?: number }> = ({ size = 14 }) => (
  <IconChevronDown size={size} style={{ transform: 'rotate(-90deg)' }} />
);

export const PopMenuDivider: React.FC<{ label?: string }> = ({ label }) =>
  label ? <div className="pop-menu-heading">{label}</div> : <div className="pop-menu-sep" />;
