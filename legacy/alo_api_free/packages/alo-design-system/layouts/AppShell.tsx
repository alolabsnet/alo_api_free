import React, { useEffect } from 'react';
import { Menu, X } from 'lucide-react';
import { cx } from '../components/cx';

export interface ShellNavItem {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
}

export interface ShellNavGroup {
  label: string;
  items: ShellNavItem[];
}

export interface AppShellProps {
  brandKicker: string; // small line above the product name, e.g. "ALO Labs"
  brandName: string; // product name, e.g. "ALO AI Gateway"
  groups: ShellNavGroup[];
  activeId: string;
  onNavigate: (id: string) => void;
  mobileNavOpen: boolean;
  setMobileNavOpen: (open: boolean) => void;
  topbarTitle?: React.ReactNode;
  topbarAction?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
}

// Sidebar is a static column at 1024px+. Below that it becomes a drawer with a
// backdrop button, Escape to close, and a labelled menu toggle.
export function AppShell({
  brandKicker, brandName, groups, activeId, onNavigate, mobileNavOpen, setMobileNavOpen,
  topbarTitle, topbarAction, footer, children,
}: AppShellProps) {
  useEffect(() => {
    if (!mobileNavOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileNavOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobileNavOpen, setMobileNavOpen]);

  return (
    <div className="flex min-h-screen bg-canvas text-foreground">
      {mobileNavOpen && (
        <button
          type="button"
          aria-label="Close navigation"
          className="fixed inset-0 z-40 bg-black/50 lg:hidden"
          onClick={() => setMobileNavOpen(false)}
        />
      )}

      <aside
        aria-label="Primary"
        className={cx(
          'fixed inset-y-0 left-0 z-50 flex w-64 flex-col border-r border-line bg-surface transition-transform duration-200',
          'lg:static lg:translate-x-0',
          mobileNavOpen ? 'translate-x-0' : '-translate-x-full',
        )}
      >
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-line px-5">
          <div className="min-w-0">
            <p className="type-label text-muted">{brandKicker}</p>
            <p className="type-h3 truncate text-foreground">{brandName}</p>
          </div>
          <button
            type="button"
            aria-label="Close navigation"
            className="rounded-md p-2 text-muted hover:text-foreground lg:hidden"
            onClick={() => setMobileNavOpen(false)}
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>

        <nav aria-label="Sections" className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
          {groups.map((group) => (
            <div key={group.label} className="space-y-1">
              <p className="type-label px-3 pb-1 text-muted">{group.label}</p>
              {group.items.map((item) => {
                const active = item.id === activeId;
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => onNavigate(item.id)}
                    className={cx(
                      'type-small flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors max-sm:min-h-11',
                      active
                        ? 'bg-primary-soft font-medium text-brand'
                        : 'text-muted hover:bg-surface-subtle hover:text-foreground',
                    )}
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        {footer && <div className="shrink-0 space-y-2 border-t border-line p-3">{footer}</div>}
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-line bg-surface px-4 sm:px-8">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              aria-label="Open navigation"
              aria-expanded={mobileNavOpen}
              className="-ml-1.5 rounded-md p-2 text-muted hover:bg-surface-subtle hover:text-foreground lg:hidden"
              onClick={() => setMobileNavOpen(true)}
            >
              <Menu className="h-4 w-4" aria-hidden />
            </button>
            <div className="type-caption min-w-0 truncate text-muted">{topbarTitle}</div>
          </div>
          {topbarAction}
        </header>
        <main id="main" className="flex-1 overflow-y-auto px-4 py-6 sm:px-8 sm:py-8">
          <div className="mx-auto w-full max-w-[1320px]">{children}</div>
        </main>
      </div>
    </div>
  );
}
