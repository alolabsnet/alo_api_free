import React, { useEffect } from 'react';

export interface AloModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  maxWidthClass?: string;
}

export function AloModal({
  open,
  onClose,
  title,
  description,
  children,
  maxWidthClass = 'max-w-md',
}: AloModalProps) {
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0B1020]/65 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="alo-modal-title"
    >
      <div
        className={`w-full ${maxWidthClass} rounded-2xl border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] shadow-xl p-6 space-y-4`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <h2 id="alo-modal-title" className="text-base font-semibold text-[#101D50] dark:text-slate-100">
              {title}
            </h2>
            {description && (
              <p className="text-xs text-[#526074] dark:text-slate-400">{description}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="p-1.5 rounded-md text-[#526074] hover:text-[#101D50] dark:text-slate-400 dark:hover:text-slate-100 hover:bg-[#EDF1F8] dark:hover:bg-[#17213F] transition-colors"
          >
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
