import React from 'react';
import { CircleCheck, CircleX, Info, TriangleAlert, CircleDashed } from 'lucide-react';
import { cx } from './cx';

export type StatusTone = 'success' | 'warning' | 'error' | 'info' | 'neutral';

const TONE: Record<StatusTone, { cls: string; Icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }> }> = {
  success: { cls: 'bg-success-soft text-success', Icon: CircleCheck },
  warning: { cls: 'bg-warning-soft text-warning', Icon: TriangleAlert },
  error: { cls: 'bg-error-soft text-error', Icon: CircleX },
  info: { cls: 'bg-info-soft text-info', Icon: Info },
  neutral: { cls: 'bg-surface-subtle text-muted', Icon: CircleDashed },
};

export interface StatusBadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  tone?: StatusTone;
}

// Status is never color-only: each tone has an icon and the children text label.
export function StatusBadge({ tone = 'neutral', className, children, ...rest }: StatusBadgeProps) {
  const { cls, Icon } = TONE[tone];
  return (
    <span className={cx('type-caption inline-flex items-center gap-1.5 rounded-md px-2 py-0.5', cls, className)} {...rest}>
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
      {children}
    </span>
  );
}
