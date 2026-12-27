import React from 'react';
import { ChevronRight } from 'lucide-react';
import { cx } from '../components/cx';

export interface Crumb {
  label: string;
  href?: string;
  onNavigate?: () => void;
}

export interface PageHeaderProps {
  title: string;
  description?: React.ReactNode;
  breadcrumbs?: Crumb[];
  actions?: React.ReactNode;
  className?: string;
}

// One h1 per page. Breadcrumbs are a labelled nav; the last crumb is the current page.
export function PageHeader({ title, description, breadcrumbs, actions, className }: PageHeaderProps) {
  return (
    <header className={cx('space-y-2 border-b border-line pb-5', className)}>
      {breadcrumbs && breadcrumbs.length > 0 && (
        <nav aria-label="Breadcrumb">
          <ol className="type-caption flex flex-wrap items-center gap-1 text-muted">
            {breadcrumbs.map((c, i) => {
              const last = i === breadcrumbs.length - 1;
              return (
                <li key={`${c.label}-${i}`} className="flex items-center gap-1">
                  {i > 0 && <ChevronRight className="h-3 w-3" aria-hidden />}
                  {last || !c.onNavigate ? (
                    <span aria-current={last ? 'page' : undefined} className={last ? 'font-medium text-foreground' : undefined}>
                      {c.label}
                    </span>
                  ) : (
                    <button type="button" onClick={c.onNavigate} className="hover:text-foreground hover:underline">
                      {c.label}
                    </button>
                  )}
                </li>
              );
            })}
          </ol>
        </nav>
      )}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="type-h1 text-foreground">{title}</h1>
          {description && <div className="type-body mt-1 max-w-3xl text-muted">{description}</div>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </header>
  );
}
