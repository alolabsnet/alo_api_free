import React from 'react';
import { CircleX, Inbox } from 'lucide-react';
import { cx } from './cx';
import { AloButton } from './Button';

export function EmptyState({ title, description, action, className }: {
  title: string;
  description?: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cx('flex flex-col items-center gap-3 rounded-xl border border-dashed border-line-strong bg-surface px-6 py-10 text-center', className)}>
      <Inbox className="h-6 w-6 text-muted" aria-hidden />
      <p className="type-h3 text-foreground">{title}</p>
      {description && <p className="type-small max-w-md text-muted">{description}</p>}
      {action}
    </div>
  );
}

// Retry is shown only when a handler is provided. No fake buttons.
export function ErrorState({ title = 'Something went wrong', message, onRetry, className }: {
  title?: string;
  message?: string;
  onRetry?: () => void;
  className?: string;
}) {
  return (
    <div role="alert" className={cx('space-y-3 rounded-xl border border-error/40 bg-error-soft p-6 text-foreground', className)}>
      <div className="flex items-center gap-2">
        <CircleX className="h-4 w-4 text-error" aria-hidden />
        <p className="type-h3">{title}</p>
      </div>
      {message && <p className="type-body text-muted">{message}</p>}
      {onRetry && (
        <AloButton variant="outline" onClick={onRetry}>
          Try again
        </AloButton>
      )}
    </div>
  );
}

// Skeleton announces its loading state; the pulse is removed by reduced-motion CSS.
export function Skeleton({ rows = 3, label = 'Loading', className }: { rows?: number; label?: string; className?: string }) {
  return (
    <div role="status" aria-busy="true" className={cx('space-y-3', className)}>
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-16 animate-pulse rounded-xl bg-surface-subtle" aria-hidden />
      ))}
    </div>
  );
}
