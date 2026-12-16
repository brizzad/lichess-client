import React from 'react';
import { IconChevronDown } from '../components/Icons';

/** Collapsible section in the style of Lichess's folded preference groups. */
export const Fold: React.FC<{
  title: React.ReactNode;
  hint?: React.ReactNode;
  defaultOpen?: boolean;
  className?: string;
  id?: string;
  children: React.ReactNode;
}> = ({ title, hint, defaultOpen, className, id, children }) => {
  // Only the initial value matters; afterwards the user opens and closes it.
  const [initialOpen] = React.useState(Boolean(defaultOpen));
  return (
    <details className={`pl-fold ${className ?? ''}`} open={initialOpen} id={id}>
      <summary>
        <IconChevronDown size={14} className="pl-fold-chev" />
        <span className="pl-fold-title">{title}</span>
        {hint && <span className="pl-fold-hint">{hint}</span>}
      </summary>
      <div className="pl-fold-body">{children}</div>
    </details>
  );
};
