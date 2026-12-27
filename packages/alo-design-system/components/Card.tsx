import React from 'react';
import { cx } from './cx';

export interface PanelProps extends Omit<React.HTMLAttributes<HTMLElement>, 'title'> {
  title?: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  elevation?: 0 | 1 | 2 | 3;
  padded?: boolean;
}

const ELEVATION: Record<number, string> = {
  0: '',
  1: 'shadow-elevation-1',
  2: 'shadow-elevation-2',
  3: 'shadow-elevation-3',
};

// Panel: the standard card. A titled panel is a labelled region (landmark for screen readers).
export function Panel({ title, description, actions, elevation = 0, padded = true, className, children, ...rest }: PanelProps) {
  const headingId = React.useId();
  return (
    <section
      aria-labelledby={title ? headingId : undefined}
      className={cx('rounded-xl border border-line bg-surface text-foreground', ELEVATION[elevation], className)}
      {...rest}
    >
      {(title || actions) && (
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0">
            {title && (
              <h2 id={headingId} className="type-h3 text-foreground">
                {title}
              </h2>
            )}
            {description && <p className="type-small mt-1 text-muted">{description}</p>}
          </div>
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={cx(padded && 'p-5')}>{children}</div>
    </section>
  );
}
