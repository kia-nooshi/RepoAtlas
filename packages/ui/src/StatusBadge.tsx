import type {ReactNode} from 'react';

interface StatusBadgeProps {
  tone: 'pending' | 'positive' | 'negative';
  children: ReactNode;
}

export function StatusBadge({tone, children}: StatusBadgeProps) {
  return (
    <span className="status-badge" data-tone={tone} role="status">
      <span className="status-dot" aria-hidden="true" />
      {children}
    </span>
  );
}
