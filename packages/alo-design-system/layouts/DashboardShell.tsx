import React from 'react';

export interface AloDashboardShellProps {
  sidebar: React.ReactNode;
  header: React.ReactNode;
  mobileMenuOpen: boolean;
  onCloseMobileMenu: () => void;
  children: React.ReactNode;
}

/**
 * Shared ALO Labs responsive dashboard frame:
 * - Fixed 248px sidebar on desktop, slide-over drawer on mobile/tablet
 * - 56px top navigation bar with breadcrumb & primary action slot
 * - Scrollable content viewport with 1320px container cap
 */
export function AloDashboardShell({
  sidebar,
  header,
  mobileMenuOpen,
  onCloseMobileMenu,
  children,
}: AloDashboardShellProps) {
  return (
    <div className="min-h-screen flex bg-[#F6F8FC] dark:bg-[#0B1020] text-[#101D50] dark:text-slate-100">
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-[#0B1020]/60 lg:hidden"
          onClick={onCloseMobileMenu}
          aria-hidden="true"
        />
      )}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-[248px] border-r border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] flex flex-col transition-transform duration-200 ease-out lg:static lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {sidebar}
      </aside>
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 border-b border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] px-4 sm:px-8 flex items-center justify-between gap-4 shrink-0">
          {header}
        </header>
        <main className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 sm:py-8">
          <div className="mx-auto max-w-[1320px]">{children}</div>
        </main>
      </div>
    </div>
  );
}
