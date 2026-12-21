interface IconProps {
  className?: string;
}

const base = {
  viewBox: '0 0 24 24',
  'aria-hidden': true,
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const;

/** Marca do app: bola de captura estilizada, usada na topbar e no login. */
export const BrandMark = ({ className = 'h-5 w-5' }: IconProps) => (
  <svg {...base} className={className} strokeWidth={1.9}>
    <circle cx="12" cy="12" r="8.4" />
    <path d="M3.6 12h4.1M16.3 12h4.1" />
    <circle cx="12" cy="12" r="2.5" fill="currentColor" stroke="none" />
  </svg>
);

export const CloseIcon = ({ className = 'h-4 w-4' }: IconProps) => (
  <svg {...base} className={className}>
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
);

export const PlusIcon = ({ className = 'h-4 w-4' }: IconProps) => (
  <svg {...base} className={className}>
    <path d="M12 5v14M5 12h14" />
  </svg>
);

export const CheckIcon = ({ className = 'h-4 w-4' }: IconProps) => (
  <svg {...base} className={className}>
    <path d="M5 12.5l4.2 4.2L19 7" />
  </svg>
);

export const AlertIcon = ({ className = 'h-4 w-4' }: IconProps) => (
  <svg {...base} className={className}>
    <path d="M12 4.5l8.5 15h-17l8.5-15z" />
    <path d="M12 10v4.2M12 16.8h.01" />
  </svg>
);

export const ExternalIcon = ({ className = 'h-4 w-4' }: IconProps) => (
  <svg {...base} className={className}>
    <path d="M8 16L16 8M9.5 8H16v6.5" />
  </svg>
);

export const UserIcon = ({ className = 'h-4 w-4' }: IconProps) => (
  <svg {...base} className={className}>
    <circle cx="12" cy="8.2" r="3.4" />
    <path d="M5 20c.7-3.4 3.3-5.4 7-5.4s6.3 2 7 5.4" />
  </svg>
);

export const PlayIcon = ({ className = 'h-4 w-4' }: IconProps) => (
  <svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor" className={className}>
    <path d="M8 5.5v13l10-6.5-10-6.5z" />
  </svg>
);

export const ChevronRightIcon = ({ className = 'h-4 w-4' }: IconProps) => (
  <svg {...base} className={className}>
    <path d="M9 6l6 6-6 6" />
  </svg>
);

export const ChevronDownIcon = ({ className = 'h-4 w-4' }: IconProps) => (
  <svg {...base} className={className}>
    <path d="M6 9l6 6 6-6" />
  </svg>
);

export const ArrowLeftIcon = ({ className = 'h-4 w-4' }: IconProps) => (
  <svg {...base} className={className}>
    <path d="M19 12H5M11 6l-6 6 6 6" />
  </svg>
);

export const RefreshIcon = ({ className = 'h-4 w-4' }: IconProps) => (
  <svg {...base} className={className} strokeWidth={2}>
    <path d="M20 6v5h-5" />
    <path d="M4 18v-5h5" />
    <path d="M6.1 9a7 7 0 0 1 11.3-1.9L20 11M4 13l2.6 3.9A7 7 0 0 0 17.9 15" />
  </svg>
);

export const TvIcon = ({ className = 'h-4 w-4' }: IconProps) => (
  <svg {...base} className={className} strokeWidth={1.7}>
    <rect x="3" y="4.5" width="18" height="12.5" rx="1.8" />
    <path d="M8 21h8M12 17v4" />
    <path d="M10.4 8.6l3.9 2.3-3.9 2.3z" fill="currentColor" stroke="none" />
  </svg>
);

export const ClockIcon = ({ className = 'h-4 w-4' }: IconProps) => (
  <svg {...base} className={className} strokeWidth={1.7}>
    <circle cx="12" cy="12" r="8.4" />
    <path d="M12 8v4l2.6 1.6" />
  </svg>
);

export const StarIcon = ({
  filled,
  className = 'h-4 w-4',
}: {
  filled: boolean;
  className?: string;
}) => (
  <svg
    viewBox="0 0 24 24"
    aria-hidden="true"
    fill={filled ? 'currentColor' : 'none'}
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinejoin="round"
    className={className}
  >
    <path d="M12 3.6l2.55 5.2 5.75.85-4.15 4.05.98 5.7L12 16.7l-5.13 2.7.98-5.7L3.7 9.65l5.75-.85L12 3.6z" />
  </svg>
);
