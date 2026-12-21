interface FavoriteButtonProps {
  isFavorite: boolean;
  onToggle: () => void;
  variant?: 'overlay' | 'plain';
  size?: 'sm' | 'md';
  className?: string;
}

const StarIcon = ({ filled, className }: { filled: boolean; className: string }) => (
  <svg
    viewBox="0 0 24 24"
    aria-hidden="true"
    className={className}
    fill={filled ? 'currentColor' : 'none'}
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinejoin="round"
  >
    <path d="M12 3.6l2.55 5.2 5.75.85-4.15 4.05.98 5.7L12 16.7l-5.13 2.7.98-5.7L3.7 9.65l5.75-.85L12 3.6z" />
  </svg>
);

/** Estrela de favorito usada nas listas, no grupo de vídeo e no modal. */
const FavoriteButton = ({
  isFavorite,
  onToggle,
  variant = 'plain',
  size = 'md',
  className = '',
}: FavoriteButtonProps) => {
  const styles =
    variant === 'overlay'
      ? isFavorite
        ? 'border-amber-400/40 bg-amber-500/20 text-amber-300 hover:bg-amber-500/30'
        : 'border-white/10 bg-black/50 text-slate-300 hover:border-amber-300/40 hover:text-amber-300'
      : isFavorite
        ? 'border-transparent bg-amber-500/10 text-amber-300 hover:bg-amber-500/20'
        : 'border-transparent text-slate-500 hover:bg-ink-800 hover:text-amber-300';

  const sizing =
    size === 'sm'
      ? 'h-8 w-8 rounded-md [&>svg]:h-4 [&>svg]:w-4 sm:h-6 sm:w-6 sm:[&>svg]:h-3.5 sm:[&>svg]:w-3.5'
      : 'h-8 w-8 rounded-lg [&>svg]:h-4 [&>svg]:w-4 sm:h-7 sm:w-7';

  return (
    <button
      type="button"
      onClick={e => {
        e.stopPropagation();
        onToggle();
      }}
      aria-pressed={isFavorite}
      title={isFavorite ? 'Remover dos favoritos' : 'Favoritar time'}
      className={`inline-flex shrink-0 cursor-pointer items-center justify-center border transition-colors ${styles} ${sizing} ${className}`}
    >
      <StarIcon filled={isFavorite} className="h-4 w-4" />
    </button>
  );
};

export default FavoriteButton;
