import React from 'react';
import { cx } from '../components/cx';

// Responsive grid from tokens/tokens.json: 4 columns (base), 8 (md, 768px), 12 (lg, 1024px).
// Tailwind needs literal class names, so the maps below are written out in full.
const GRID_COLS = 'grid grid-cols-4 gap-4 md:grid-cols-8 md:gap-5 lg:grid-cols-12 lg:gap-6';

export function Grid({ className, ...rest }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cx(GRID_COLS, className)} {...rest} />;
}

export type Span12 = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12;
export interface ColProps extends React.HTMLAttributes<HTMLDivElement> {
  base?: 1 | 2 | 3 | 4; // out of 4 columns
  md?: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8; // out of 8 columns
  lg?: Span12; // out of 12 columns
}

const BASE: Record<1 | 2 | 3 | 4, string> = {
  1: 'col-span-1', 2: 'col-span-2', 3: 'col-span-3', 4: 'col-span-4',
};
const MD: Record<1 | 2 | 3 | 4 | 5 | 6 | 7 | 8, string> = {
  1: 'md:col-span-1', 2: 'md:col-span-2', 3: 'md:col-span-3', 4: 'md:col-span-4',
  5: 'md:col-span-5', 6: 'md:col-span-6', 7: 'md:col-span-7', 8: 'md:col-span-8',
};
const LG: Record<Span12, string> = {
  1: 'lg:col-span-1', 2: 'lg:col-span-2', 3: 'lg:col-span-3', 4: 'lg:col-span-4',
  5: 'lg:col-span-5', 6: 'lg:col-span-6', 7: 'lg:col-span-7', 8: 'lg:col-span-8',
  9: 'lg:col-span-9', 10: 'lg:col-span-10', 11: 'lg:col-span-11', 12: 'lg:col-span-12',
};

export function Col({ base = 4, md, lg, className, ...rest }: ColProps) {
  return (
    <div
      className={cx(
        BASE[base],
        md !== undefined && MD[md],
        lg !== undefined && LG[lg],
        className,
      )}
      {...rest}
    />
  );
}
