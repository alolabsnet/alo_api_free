import React from 'react';
import { cx } from './cx';

export interface TextFieldProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label: string;
  hint?: string;
  error?: string;
}

// Visible label, linked hint and error text, aria-invalid, and a 3:1 input boundary.
export function TextField({ label, hint, error, id, className, ...rest }: TextFieldProps) {
  const autoId = React.useId();
  const inputId = id ?? autoId;
  const hintId = hint ? `${inputId}-hint` : undefined;
  const errorId = error ? `${inputId}-error` : undefined;
  return (
    <div className="space-y-1.5">
      <label htmlFor={inputId} className="type-small block font-medium text-foreground">
        {label}
      </label>
      <input
        id={inputId}
        aria-invalid={error ? true : undefined}
        aria-describedby={[hintId, errorId].filter(Boolean).join(' ') || undefined}
        className={cx(
          'type-body block w-full min-h-8 rounded-lg border border-line-strong bg-field px-3 py-1.5 text-foreground',
          'placeholder:text-muted max-sm:min-h-11',
          error && 'border-error',
          className,
        )}
        {...rest}
      />
      {hint && (
        <p id={hintId} className="type-caption text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="type-caption font-medium text-error">
          {error}
        </p>
      )}
    </div>
  );
}
