import React, { useEffect, useRef, useState } from 'react';

export interface AloTabItem<T extends string> {
  id: T;
  label: string;
}

export function AloTabs<T extends string>({
  items,
  activeId,
  onChange,
  variant = 'segmented',
  ariaLabel = 'Tabs',
}: {
  items: AloTabItem<T>[];
  activeId: T;
  onChange: (id: T) => void;
  variant?: 'segmented' | 'underline';
  ariaLabel?: string;
}) {
  if (variant === 'underline') {
    return (
      <div
        role="tablist"
        aria-label={ariaLabel}
        className="flex items-center gap-4 border-b border-[#E2E8F0] dark:border-[#23304F] overflow-x-auto"
      >
        {items.map((item) => {
          const active = item.id === activeId;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onChange(item.id)}
              className={`pb-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'border-[#1454B8] dark:border-[#60A5FA] text-[#101D50] dark:text-slate-100'
                  : 'border-transparent text-[#526074] dark:text-slate-400 hover:text-[#101D50] dark:hover:text-slate-200'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#EDF1F8] dark:bg-[#151E38] overflow-x-auto"
    >
      {items.map((item) => {
        const active = item.id === activeId;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(item.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              active
                ? 'bg-white dark:bg-[#17213F] text-[#101D50] dark:text-slate-100 shadow-sm'
                : 'text-[#526074] dark:text-slate-400 hover:text-[#101D50] dark:hover:text-slate-100'
            }`}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}

export interface AloDropdownOption {
  id: string;
  label: string;
  onSelect: () => void;
  danger?: boolean;
}

export function AloDropdown({
  label,
  options,
}: {
  label: string;
  options: AloDropdownOption[];
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onOutside(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative inline-block">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] text-[#101D50] dark:text-slate-100 hover:bg-[#F6F8FC] dark:hover:bg-[#17213F] transition-colors whitespace-nowrap"
      >
        <span>{label}</span>
        <span aria-hidden="true" className="text-[10px] opacity-70">▾</span>
      </button>
      {open && (
        <div
          role="menu"
          className="absolute right-0 mt-1.5 min-w-[180px] z-40 rounded-lg border border-[#E2E8F0] dark:border-[#23304F] bg-white dark:bg-[#111830] shadow-lg py-1"
        >
          {options.map((opt) => (
            <button
              key={opt.id}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                opt.onSelect();
              }}
              className={`w-full text-left px-3 py-2 text-xs transition-colors ${
                opt.danger
                  ? 'text-[#B91C1C] dark:text-[#F87171] hover:bg-[#FEF2F2] dark:hover:bg-red-950/30'
                  : 'text-[#283556] dark:text-slate-200 hover:bg-[#F6F8FC] dark:hover:bg-[#17213F]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
