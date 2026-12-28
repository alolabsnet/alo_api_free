import React from 'react';

export interface AloCardProps extends React.HTMLAttributes<HTMLDivElement> {
  padding?: 'none' | 'sm' | 'md' | 'lg';
}

const PAD_CLASSES = {
  none: '',
  sm: 'p-4',
  md: 'p-5',
  lg: 'p-6',
};

/**
 * Single-elevation ALO Labs surface panel.
 * Avoid nesting bordered cards inside cards; use whitespace and hairline dividers instead.
 */
export function AloCard({ padding = 'md', className = '', children, ...rest }: AloCardProps) {
  return (
    <div
      className={`rounded-xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] ${PAD_CLASSES[padding]} ${className}`}
      {...rest}
    >
      {children}
    </div>
  );
}

export interface AloMetricCardProps {
  label: string;
  value: string | number;
  meta?: string;
  className?: string;
}

export function AloMetricCard({ label, value, meta, className = '' }: AloMetricCardProps) {
  return (
    <div className={`p-5 ${className}`}>
      <p className="text-xs font-medium text-[#526074] dark:text-slate-400">{label}</p>
      <p className="mt-2 text-2xl font-semibold font-mono tabular-nums text-[#101D50] dark:text-slate-100">
        {value}
      </p>
      {meta && (
        <p className="mt-1.5 text-xs text-[#526074] dark:text-slate-400 tabular-nums">{meta}</p>
      )}
    </div>
  );
}

export interface AloSectionHeaderProps {
  eyebrow?: string;
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
}

export function AloSectionHeader({ eyebrow, title, description, actions }: AloSectionHeaderProps) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-[#E2E8F0] dark:border-[#23304F] pb-5">
      <div className="space-y-1.5 max-w-2xl">
        {eyebrow && (
          <p className="text-xs font-medium text-[#526074] dark:text-slate-400">{eyebrow}</p>
        )}
        <h1
          className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#101D50] dark:text-slate-100"
          style={{ textWrap: 'balance' }}
        >
          {title}
        </h1>
        {description && (
          <p className="text-sm text-[#526074] dark:text-slate-400 leading-relaxed">{description}</p>
        )}
      </div>
      {actions && <div className="flex items-center gap-2 shrink-0 flex-wrap">{actions}</div>}
    </div>
  );
}
