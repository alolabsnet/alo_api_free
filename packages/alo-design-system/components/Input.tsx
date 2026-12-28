import React from 'react';

const CONTROL_BASE =
  'w-full rounded-lg border border-[#CBD5E1] dark:border-[#33446D] bg-white dark:bg-[#0B1020] px-3 py-2 text-xs text-[#101D50] dark:text-slate-100 placeholder:text-[#64748B] dark:placeholder:text-slate-500 transition-colors focus:border-[#1454B8] dark:focus:border-[#60A5FA] focus:outline-none focus:ring-2 focus:ring-[#1454B8]/20 dark:focus:ring-[#60A5FA]/25 disabled:opacity-50';

export interface AloFormFieldProps {
  label: string;
  htmlFor?: string;
  hint?: string;
  error?: string;
  children: React.ReactNode;
  className?: string;
}

export function AloFormField({ label, htmlFor, hint, error, children, className = '' }: AloFormFieldProps) {
  return (
    <div className={`space-y-1.5 ${className}`}>
      <label
        htmlFor={htmlFor}
        className="block text-xs font-medium text-[#283556] dark:text-slate-300"
      >
        {label}
      </label>
      {children}
      {error ? (
        <p role="alert" className="text-[11px] font-medium text-[#B91C1C] dark:text-[#F87171]">
          {error}
        </p>
      ) : hint ? (
        <p className="text-[11px] text-[#526074] dark:text-slate-400">{hint}</p>
      ) : null}
    </div>
  );
}

export const AloInput = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  function AloInput({ className = '', ...rest }, ref) {
    return <input ref={ref} className={`${CONTROL_BASE} ${className}`} {...rest} />;
  }
);

export const AloTextarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(
  function AloTextarea({ className = '', ...rest }, ref) {
    return <textarea ref={ref} className={`${CONTROL_BASE} ${className}`} {...rest} />;
  }
);

export const AloSelect = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(
  function AloSelect({ className = '', children, ...rest }, ref) {
    return (
      <select ref={ref} className={`${CONTROL_BASE} ${className}`} {...rest}>
        {children}
      </select>
    );
  }
);
