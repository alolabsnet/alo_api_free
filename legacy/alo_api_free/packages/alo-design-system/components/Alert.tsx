import React from 'react';
import { CircleCheck, CircleX, Info, TriangleAlert } from 'lucide-react';
import { cx } from './cx';

export type AlertTone = 'success' | 'warning' | 'error' | 'info';

const TONE: Record<AlertTone, { box: string; Icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }> }> = {
  success: { box: 'border-success/40 bg-success-soft text-foreground', Icon: CircleCheck },
  warning: { box: 'border-warning/40 bg-warning-soft text-foreground', Icon: TriangleAlert },
  error: { box: 'border-error/40 bg-error-soft text-foreground', Icon: CircleX },
  info: { box: 'border-info/40 bg-info-soft text-foreground', Icon: Info },
};

export interface AlertProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'title'> {
  tone?: AlertTone;
  title?: React.ReactNode;
}

// Errors and warnings are announced immediately (role="alert"); other tones politely (role="status").
export function Alert({ tone = 'info', title, className, children, ...rest }: AlertProps) {
  const { box, Icon } = TONE[tone];
  const assertive = tone === 'error' || tone === 'warning';
  return (
    <div
      role={assertive ? 'alert' : 'status'}
      className={cx('flex gap-3 rounded-xl border p-4 text-sm', box, className)}
      {...rest}
    >
      <Icon className={cx('mt-0.5 h-4 w-4 shrink-0', tone === 'error' ? 'text-error' : tone === 'warning' ? 'text-warning' : tone === 'success' ? 'text-success' : 'text-info')} aria-hidden />
      <div className="min-w-0 space-y-1">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className="type-body">{children}</div>}
      </div>
    </div>
  );
}
