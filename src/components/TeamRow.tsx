import type { ReceivedTeam } from '../types';
import PokemonIcon from './PokemonIcon';
import TeamBadges from './TeamBadges';
import TeamPrintThumbs from './TeamPrintThumbs';
import FavoriteButton from './FavoriteButton';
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
      className="group flex cursor-pointer items-center gap-2.5 px-3 py-2 transition-colors hover:bg-white/[0.03] focus-visible:bg-white/[0.03] focus-visible:outline-none"
    >
      <div
        className={`relative shrink-0 overflow-hidden rounded-md border border-ink-800/80 bg-ink-950 ${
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
          <span className="absolute bottom-0.5 right-0.5 rounded bg-black/75 px-1 text-[7px] font-bold leading-4 text-slate-300">
            {images.length}p
          </span>
        )}
      </div>

      <div className="min-w-0 flex-1">
        <div
          className="truncate text-[12px] font-semibold leading-tight text-slate-200 transition-colors group-hover:text-white"
          title={team.videoTitle}
        >
          {team.videoTitle}
        </div>

        <div className="mt-0.5 flex min-w-0 items-center gap-1 text-[10px] leading-tight text-slate-500">
          <span className="truncate text-slate-400">{team.channelName}</span>
          <span className="shrink-0 text-slate-700">·</span>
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
            <span className="text-[9px] text-slate-600">sem composição</span>
          )}

          {isFeed && hasTeam && (
            <span
              className={`shrink-0 text-[9px] font-semibold ${
                team.team.length === 6 ? 'text-emerald-500/80' : 'text-amber-500/80'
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
            className="grid h-8 w-8 place-items-center rounded-md text-[11px] text-sky-400 transition-colors hover:bg-ink-800 hover:text-sky-300 sm:h-6 sm:w-6 sm:text-[10px]"
            title="Abrir PokéPaste"
          >
            ↗
          </a>
        )}
        <FavoriteButton
          isFavorite={isFavorite}
          onToggle={() => onToggleFavorite(team)}
          size="sm"
        />
        <span
          aria-hidden="true"
          className="text-xs text-slate-700 transition-colors group-hover:text-slate-400"
        >
          ›
        </span>
      </div>
    </div>
  );
};

export default TeamRow;
