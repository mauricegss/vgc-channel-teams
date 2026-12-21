import type { ReceivedTeam } from '../types';
import PokemonIcon from './PokemonIcon';
import TeamBadges from './TeamBadges';
import TeamPrintThumbs from './TeamPrintThumbs';
import FavoriteButton from './FavoriteButton';
import { ExternalIcon, ChevronRightIcon } from './icons';
import { formatDate } from '../utils';

interface TeamRowProps {
  team: ReceivedTeam;
  variant: 'feed' | 'favorites';
  isFavorite: boolean;
  onSelect: (team: ReceivedTeam) => void;
  onToggleFavorite: (team: ReceivedTeam) => void;
}

/**
 * Linha compacta de um time nas colunas de feed/favoritos.
 * Thumb pequena, título em 1 linha, meta e uma linha de time — sem cards
 * altos, para caber o máximo de times possível na tela.
 */
const TeamRow = ({ team, variant, isFavorite, onSelect, onToggleFavorite }: TeamRowProps) => {
  const isFeed = variant === 'feed';
  const images = team.teamImages ?? [];
  const hasTeam = team.team.length > 0;
  const hasImages = images.length > 0;

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onSelect(team)}
      onKeyDown={e => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(team);
        }
      }}
      className="group flex cursor-pointer items-center gap-2.5 px-3 py-2 transition-colors hover:bg-ink-850 focus-visible:bg-ink-850 focus-visible:outline-none"
    >
      <div
        className={`relative shrink-0 overflow-hidden rounded-md border border-ink-800 bg-ink-950 ${
          isFeed ? 'w-[92px]' : 'w-16'
        }`}
      >
        <img
          src={team.thumbnailUrl}
          alt=""
          loading="lazy"
          className="aspect-video w-full object-cover opacity-85 transition-opacity group-hover:opacity-100"
          onError={e => {
            e.currentTarget.src = `https://i.ytimg.com/vi/${team.videoId}/hqdefault.jpg`;
          }}
        />
        {hasImages && !hasTeam && (
          <span className="absolute bottom-0.5 right-0.5 rounded-sm bg-ink-950/90 px-1 text-[9px] font-medium leading-4 text-paper-dim">
            {images.length} prints
          </span>
        )}
      </div>

      <div className="min-w-0 flex-1">
        <div
          className="truncate text-[12px] font-semibold leading-tight text-paper transition-colors group-hover:text-accent-soft"
          title={team.videoTitle}
        >
          {team.videoTitle}
        </div>

        <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[10px] leading-tight text-muted">
          <span className="truncate text-paper-dim">{team.channelName}</span>
          <span className="shrink-0">{formatDate(team.publishedAt)}</span>
        </div>

        <div className="mt-1 flex min-w-0 items-center gap-1.5">
          {hasTeam ? (
            <div className="flex min-w-0 items-center gap-0.5">
              {team.team.map((poke, i) => (
                <PokemonIcon
                  key={`${poke.name}-${i}`}
                  name={poke.name}
                  size={isFeed ? 18 : 16}
                />
              ))}
            </div>
          ) : hasImages ? (
            <TeamPrintThumbs images={images} variant="mini" />
          ) : (
            <span className="text-[9px] text-faint">sem composição</span>
          )}

          {isFeed && hasTeam && (
            <span
              className={`shrink-0 text-[9px] font-semibold tabular-nums ${
                team.team.length === 6 ? 'text-ok/90' : 'text-warn'
              }`}
            >
              {team.team.length}/6
            </span>
          )}

          {isFeed && (
            <span className="ml-auto hidden shrink-0 pl-1 sm:inline">
              <TeamBadges team={team} />
            </span>
          )}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-0.5">
        {!isFeed && team.pokepasteUrl && (
          <a
            href={team.pokepasteUrl}
            target="_blank"
            rel="noreferrer"
            onClick={e => e.stopPropagation()}
            className="grid h-9 w-9 place-items-center rounded-md text-link transition-colors hover:bg-ink-800 hover:text-link-soft sm:h-6 sm:w-6"
            title="Abrir PokéPaste"
            aria-label="Abrir PokéPaste"
          >
            <ExternalIcon className="h-3.5 w-3.5" />
          </a>
        )}
        <FavoriteButton
          isFavorite={isFavorite}
          onToggle={() => onToggleFavorite(team)}
          size="sm"
        />
        <span
          aria-hidden="true"
          className="grid h-8 w-4 place-items-center text-faint transition-colors group-hover:text-paper-dim"
        >
          <ChevronRightIcon className="h-3.5 w-3.5" />
        </span>
      </div>
    </div>
  );
};

export default TeamRow;
