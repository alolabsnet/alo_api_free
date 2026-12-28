import React from 'react';

export type AloFeedbackTone = 'info' | 'success' | 'warning' | 'error';

const ALERT_TONES: Record<AloFeedbackTone, string> = {
  info: 'border-[#C6DAF7] dark:border-[#1E3A6D] bg-[#EEF4FD] dark:bg-[#1454B8]/15 text-[#101D50] dark:text-blue-200',
  success: 'border-[#BBF7D0] dark:border-emerald-900/60 bg-[#F0FDF4] dark:bg-emerald-950/30 text-[#14532D] dark:text-emerald-200',
  warning: 'border-[#FDE68A] dark:border-amber-900/60 bg-[#FFFBEB] dark:bg-amber-950/30 text-[#78350F] dark:text-amber-200',
  error: 'border-[#FECACA] dark:border-red-900/60 bg-[#FEF2F2] dark:bg-red-950/30 text-[#7F1D1D] dark:text-red-200',
};

const STATUS_TEXT_TONES: Record<AloFeedbackTone | 'neutral', string> = {
  info: 'text-[#1454B8] dark:text-[#60A5FA]',
  success: 'text-[#15803D] dark:text-[#4ADE80]',
  warning: 'text-[#B45309] dark:text-[#FBBF24]',
  error: 'text-[#B91C1C] dark:text-[#F87171]',
  neutral: 'text-[#526074] dark:text-slate-400',
};

export interface AloAlertProps {
  tone?: AloFeedbackTone;
  title?: string;
  children: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}

/**
 * Full-perimeter hairline Alert banner (never thick left accent stripe).
 */
export function AloAlert({ tone = 'info', title, children, action, className = '' }: AloAlertProps) {
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={`flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-xl border px-4 py-3.5 text-xs ${ALERT_TONES[tone]} ${className}`}
    >
      <div className="space-y-0.5 leading-relaxed">
        {title && <p className="font-semibold">{title}</p>}
        <div>{children}</div>
      </div>
      {action && <div className="shrink-0 self-start sm:self-center">{action}</div>}
    </div>
  );
}

/**
 * Unboxed status label — never communicates state using color alone.
 */
export function AloStatusLabel({
  tone = 'neutral',
  label,
  icon,
}: {
  tone?: AloFeedbackTone | 'neutral';
  label: string;
  icon?: React.ReactNode;
}) {
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${STATUS_TEXT_TONES[tone]}`}>
      {icon}
      <span>{label}</span>
    </span>
  );
}

export function AloSkeleton({ className = 'h-12 w-full' }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`rounded-xl bg-[#E2E8F0]/70 dark:bg-[#1E2A4A]/70 animate-pulse ${className}`}
    />
  );
}

export function AloEmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-10 px-6 space-y-3">
      <h3 className="text-sm font-semibold text-[#101D50] dark:text-slate-100">{title}</h3>
      <p className="text-xs text-[#526074] dark:text-slate-400 max-w-md leading-relaxed">{description}</p>
      {action && <div className="pt-1">{action}</div>}
    </div>
  );
}

export function AloErrorState({
  title = 'Something went wrong',
  message,
  onRetry,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
}) {
  return (
    <AloAlert
      tone="error"
      title={title}
      action={
        onRetry ? (
          <button
            type="button"
            onClick={onRetry}
            className="px-3.5 py-1.5 text-xs font-medium bg-[#B91C1C] text-white rounded-lg hover:bg-[#991B1B] transition-colors whitespace-nowrap"
          >
            Retry
          </button>
        ) : undefined
      }
    >
      <span className="font-mono text-[11px]">{message}</span>
    </AloAlert>
  );
}
