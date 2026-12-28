import React from 'react';

export function AloContainer({
  width = 'dashboard',
  className = '',
  children,
}: {
  width?: 'narrow' | 'standard' | 'dashboard' | 'wide';
  className?: string;
  children: React.ReactNode;
}) {
  const maxClass =
    width === 'narrow'
      ? 'max-w-[768px]'
      : width === 'standard'
        ? 'max-w-[1200px]'
        : width === 'wide'
          ? 'max-w-[1440px]'
          : 'max-w-[1320px]';

  return <div className={`mx-auto w-full ${maxClass} ${className}`}>{children}</div>;
}

/**
 * 12-column desktop / 8-column tablet / 4-column mobile grid.
 */
export function AloGrid({
  className = '',
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={`grid grid-cols-4 md:grid-cols-8 lg:grid-cols-12 gap-4 md:gap-6 ${className}`}>
      {children}
    </div>
  );
}
