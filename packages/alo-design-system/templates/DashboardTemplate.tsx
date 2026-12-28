import React from 'react';
import { AloCard, AloMetricCard, AloSectionHeader } from '../components/Card';
import { AloDataTable } from '../components/DataTable';
import { AloEmptyState } from '../components/Feedback';

export interface AloDashboardTemplateProps {
  eyebrow?: string;
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  metrics?: { label: string; value: string | number; meta?: string }[];
  notice?: React.ReactNode;
  tableHeaders?: { label: string; align?: 'left' | 'right' }[];
  tableRows?: React.ReactNode;
  isEmpty?: boolean;
  emptyAction?: React.ReactNode;
  children?: React.ReactNode;
}

/**
 * Standard ALO Labs ecosystem dashboard page template.
 * Preserves each product's unique navigation and workflows while keeping spacing,
 * hierarchy, and typography uniform across products.
 */
export function AloDashboardTemplate({
  eyebrow,
  title,
  description,
  actions,
  metrics = [],
  notice,
  tableHeaders,
  tableRows,
  isEmpty,
  emptyAction,
  children,
}: AloDashboardTemplateProps) {
  return (
    <div className="space-y-8">
      <AloSectionHeader
        eyebrow={eyebrow}
        title={title}
        description={description}
        actions={actions}
      />

      {notice}

      {metrics.length > 0 && (
        <div className="grid grid-cols-2 lg:grid-cols-4 border border-[#E2E8F0] dark:border-[#23304F] rounded-xl bg-white dark:bg-[#111830] divide-y lg:divide-y-0 lg:divide-x divide-[#E2E8F0] dark:divide-[#23304F] overflow-hidden">
          {metrics.map((m) => (
            <AloMetricCard key={m.label} label={m.label} value={m.value} meta={m.meta} />
          ))}
        </div>
      )}

      {children}

      {tableHeaders && (
        <AloCard padding="none" className="overflow-hidden">
          <AloDataTable
            headers={tableHeaders}
            isEmpty={isEmpty}
            emptyState={
              <AloEmptyState
                title="No records yet"
                description="Entries will appear here once configured or recorded."
                action={emptyAction}
              />
            }
          >
            {tableRows}
          </AloDataTable>
        </AloCard>
      )}
    </div>
  );
}
