import React from 'react';
import {
  AloButton,
  AloLogoLockup,
  AloDashboardTemplate,
  AloStatusLabel,
} from '../index';

/**
 * Reference integration example for any React + Tailwind v4 ALO Labs product.
 */
export function ExampleProductPage() {
  return (
    <AloDashboardTemplate
      eyebrow="ALO Labs · Intelligence. Engineered."
      title="Example Workspace"
      description="Reference layout inheriting ALO Orange, Blue, Navy, and semantic spacing tokens."
      actions={
        <>
          <AloButton variant="outline">Documentation</AloButton>
          <AloButton variant="primary">Create Resource</AloButton>
        </>
      }
      metrics={[
        { label: 'Active Services', value: 12, meta: 'Nominal operation' },
        { label: 'Latency (p95)', value: '142 ms', meta: 'Measured over 24h' },
      ]}
      tableHeaders={[
        { label: 'Service' },
        { label: 'Status' },
        { label: 'Owner', align: 'right' },
      ]}
      tableRows={
        <tr>
          <td className="pl-5 pr-4 py-3 font-medium">
            <AloLogoLockup variant="product" productName="AI" size="sm" />
          </td>
          <td className="px-4 py-3">
            <AloStatusLabel tone="success" label="Healthy" />
          </td>
          <td className="pl-4 pr-5 py-3 text-right font-mono tabular-nums">api.alolabs.net</td>
        </tr>
      }
    />
  );
}
