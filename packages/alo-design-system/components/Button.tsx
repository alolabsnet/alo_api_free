import React from 'react';

export type AloButtonVariant = 'primary' | 'secondary' | 'accent' | 'outline' | 'ghost' | 'danger';
export type AloButtonSize = 'sm' | 'md' | 'lg';

export interface AloButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: AloButtonVariant;
  size?: AloButtonSize;
  loading?: boolean;
}

const VARIANT_CLASSES: Record<AloButtonVariant, string> = {
  primary:
    'bg-[#1454B8] text-white hover:bg-[#0F459A] dark:bg-[#3B82F6] dark:hover:bg-[#2563EB] focus-visible:outline-[#1454B8] dark:focus-visible:outline-[#60A5FA]',
  secondary:
    'bg-[#101D50] text-white hover:bg-[#17286A] dark:bg-[#17213F] dark:text-slate-100 dark:hover:bg-[#1E2B52] border border-transparent dark:border-[#33446D]',
  // Accessible darkened ALO Orange (#C23E06 = 5.09:1 contrast with white text)
  accent:
    'bg-[#C23E06] text-white hover:bg-[#A83405] dark:bg-[#F4510B] dark:hover:bg-[#DC4607] focus-visible:outline-[#F4510B]',
  outline:
    'bg-white text-[#101D50] border border-[#E2E8F0] hover:bg-[#F6F8FC] dark:bg-[#111830] dark:text-slate-100 dark:border-[#23304F] dark:hover:bg-[#17213F]',
  ghost:
    'bg-transparent text-[#283556] hover:bg-[#EDF1F8] dark:text-slate-300 dark:hover:bg-[#17213F]',
  danger:
    'bg-[#B91C1C] text-white hover:bg-[#991B1B] dark:bg-[#DC2626] dark:hover:bg-[#B91C1C]',
};

const SIZE_CLASSES: Record<AloButtonSize, string> = {
  sm: 'px-3 py-1.5 text-xs min-h-[32px]',
  md: 'px-4 py-2 text-xs min-h-[36px]',
  lg: 'px-5 py-2.5 text-sm min-h-[44px]',
};

export function AloButton({
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled,
  type = 'button',
  className = '',
  children,
  ...rest
}: AloButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={`inline-flex items-center justify-center gap-2 font-medium rounded-lg transition-colors duration-150 whitespace-nowrap shrink-0 disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${className}`}
      {...rest}
    >
      {loading && (
        <span
          aria-hidden="true"
          className="h-3.5 w-3.5 rounded-full border-2 border-current border-t-transparent animate-spin"
        />
      )}
      {children}
    </button>
  );
}
