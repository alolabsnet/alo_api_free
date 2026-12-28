import React from 'react';

export interface AloLogoProps {
  /** Size in pixels for the icon mark */
  size?: number;
  className?: string;
  title?: string;
}

/**
 * Provisional geometric ALO Labs emblem.
 * NOTE: Official raster/SVG brand artwork was not attached in this workspace.
 * Replace this SVG geometry directly with the official master SVG once supplied.
 * Preserves brand color proportions: Navy (#101D50), Blue (#1454B8), Orange (#F4510B).
 */
export function AloMark({ size = 28, className = '', title = 'ALO Labs' }: AloLogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label={title}
      className={`shrink-0 ${className}`}
    >
      <rect width="32" height="32" rx="8" fill="#101D50" />
      <path d="M8.5 23L14.2 9H17.8L23.5 23H19.9L16 13.1L12.1 23H8.5Z" fill="#FFFFFF" />
      <path d="M12.6 19.2H19.4L20.5 22H11.5L12.6 19.2Z" fill="#1454B8" />
      <circle cx="24" cy="8.5" r="3" fill="#F4510B" />
    </svg>
  );
}

export interface AloLogoLockupProps {
  variant?: 'horizontal' | 'compact' | 'product';
  productName?: string;
  showTagline?: boolean;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

/**
 * Unified ALO Labs logo lockup for headers, sidebars, login screens, and docs.
 * Uses semantic light/dark text colors so it adapts automatically across themes.
 */
export function AloLogoLockup({
  variant = 'horizontal',
  productName,
  showTagline = false,
  size = 'md',
  className = '',
}: AloLogoLockupProps) {
  const iconSize = size === 'sm' ? 24 : size === 'lg' ? 36 : 28;
  const wordSize = size === 'sm' ? 'text-sm' : size === 'lg' ? 'text-xl' : 'text-[15px]';

  if (variant === 'compact') {
    return <AloMark size={iconSize} className={className} />;
  }

  return (
    <span className={`inline-flex items-center gap-2.5 min-w-0 ${className}`}>
      <AloMark size={iconSize} />
      <span className="flex flex-col leading-none min-w-0">
        <span className={`font-display font-semibold tracking-tight whitespace-nowrap truncate ${wordSize} text-[#101D50] dark:text-slate-100`}>
          {variant === 'product' && productName ? (
            <>
              ALO <span className="text-[#1454B8] dark:text-[#60A5FA]">{productName}</span>
            </>
          ) : (
            <>
              ALO <span className="font-normal text-[#526074] dark:text-slate-400">Labs</span>
            </>
          )}
        </span>
        {showTagline && (
          <span className="mt-1 text-[10px] font-medium tracking-wide text-[#526074] dark:text-slate-400 whitespace-nowrap">
            Intelligence. Engineered.
          </span>
        )}
      </span>
    </span>
  );
}
