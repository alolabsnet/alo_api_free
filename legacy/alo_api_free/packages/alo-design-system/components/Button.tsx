import React from 'react';
import { cx } from './cx';

export type ButtonVariant = 'primary' | 'secondary' | 'accent' | 'outline' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

// Fill colors pair with their on-color token. Filled buttons carry the label contrast requirement (4.5:1).
const VARIANT: Record<ButtonVariant, string> = {
  primary: 'bg-primary text-on-primary hover:bg-primary-hover',
  secondary: 'bg-secondary text-on-primary hover:bg-secondary-hover',
  accent: 'bg-accent text-on-accent hover:bg-accent-hover',
  outline: 'border border-line-strong bg-surface text-foreground hover:bg-surface-subtle',
  ghost: 'text-foreground hover:bg-surface-subtle',
  danger: 'border border-error/40 bg-surface text-error hover:bg-error-soft',
};

// Desktop height 32px; below 640px the target grows to 44px (WCAG 2.5.8 / touch guidance).
const SIZE: Record<ButtonSize, string> = {
  sm: 'min-h-8 px-3 text-xs max-sm:min-h-11',
  md: 'min-h-9 px-4 text-sm max-sm:min-h-11',
};

export function Button({ variant = 'primary', size = 'sm', className, type = 'button', ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-lg font-medium whitespace-nowrap transition-colors',
        'disabled:cursor-not-allowed disabled:opacity-50',
        VARIANT[variant],
        SIZE[size],
        className,
      )}
      {...rest}
    />
  );
}
