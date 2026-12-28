import React from 'react';

export interface AloDataTableProps {
  headers: { label: string; align?: 'left' | 'right'; className?: string }[];
  children: React.ReactNode;
  caption?: string;
  emptyState?: React.ReactNode;
  isEmpty?: boolean;
}

/**
 * High-density responsive data table adhering to ALO Labs spacing and tabular numerals.
 */
export function AloDataTable({ headers, children, caption, emptyState, isEmpty }: AloDataTableProps) {
  if (isEmpty && emptyState) {
    return <div className="p-6">{emptyState}</div>;
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-xs">
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead className="border-b border-[#E2E8F0] dark:border-[#23304F] text-[#526074] dark:text-slate-400 bg-[#F6F8FC] dark:bg-[#0E152B]">
          <tr>
            {headers.map((h, i) => (
              <th
                key={`${h.label}-${i}`}
                scope="col"
                className={`px-4 py-2.5 font-medium whitespace-nowrap ${
                  h.align === 'right' ? 'text-right' : 'text-left'
                } ${i === 0 ? 'pl-5' : ''} ${i === headers.length - 1 ? 'pr-5' : ''} ${h.className || ''}`}
              >
                {h.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-[#EDF1F8] dark:divide-[#1D2845]">{children}</tbody>
      </table>
    </div>
  );
}
