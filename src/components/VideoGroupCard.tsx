import { useState } from 'react';
import type { ReceivedTeam } from '../types';
import PokemonIcon from './PokemonIcon';
import TeamBadges from './TeamBadges';
import TeamPrintThumbs from './TeamPrintThumbs';
import FavoriteButton from './FavoriteButton';
import { formatDate } from '../utils';

interface VideoGroupCardProps {
  teams: ReceivedTeam[];
  favoriteIds: Set<string>;
  onSelect: (team: ReceivedTeam) => void;
  onToggleFavorite: (team: ReceivedTeam) => void;
}

interface GroupTeamRowProps {
  team: ReceivedTeam;
  isFavorite: boolean;
  onSelect: (team: ReceivedTeam) => void;
  onToggleFavorite: (team: ReceivedTeam) => void;
}

const ChevronIcon = ({ open }: { open: boolean }) => (
  <svg
    viewBox="0 0 24 24"
    aria-hidden="true"
    className={`h-3.5 w-3.5 shrink-0 text-slate-600 transition-transform ${open ? 'rotate-180' : ''}`}
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M6 9l6 6 6-6" />
  </svg>
);

/** Linha de um time dentro do vídeo. */
const GroupTeamRow = ({ team, isFavorite, onSelect, onToggleFavorite }: GroupTeamRowProps) => {
  const images = team.teamImages ?? [];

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
      className="group/team flex cursor-pointer items-center gap-2 bg-ink-950/70 px-3 py-2 transition-colors hover:bg-ink-900 focus-visible:bg-ink-900 focus-visible:outline-none sm:py-1.5"
    >
      <div className="flex shrink-0 items-center gap-0.5">
        {team.team.length > 0 ? (
          team.team.map((poke, i) => (
            <PokemonIcon key={`${poke.name}-${i}`} name={poke.name} size={18} />
          ))
        ) : images.length > 0 ? (
          <TeamPrintThumbs images={images} variant="mini" />
        ) : (
          <span className="text-[9px] text-slate-600">sem composição</span>
        )}
      </div>

      <div className="min-w-0 flex-1">
        <TeamBadges team={team} />
      </div>

      <FavoriteButton isFavorite={isFavorite} onToggle={() => onToggleFavorite(team)} size="sm" />
    </div>
  );
};

/**
 * Vídeo com vários times: cabeçalho único (thumb/título/canal) e uma lista
 * interna compacta, recolhível. Compilações com muitos times começam
 * recolhidas para não empurrar o feed.
 */
const VideoGroupCard = ({ teams, favoriteIds, onSelect, onToggleFavorite }: VideoGroupCardProps) => {
  const head = teams[0];
  const [open, setOpen] = useState(teams.length <= 4);

  if (!head) return null;

  return (
    <div>
      <div
        role="button"
        tabIndex={0}
        aria-expanded={open}
        onClick={() => setOpen(value => !value)}
        onKeyDown={e => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setOpen(value => !value);
          }
        }}
        className="group flex cursor-pointer items-center gap-2.5 px-3 py-2 transition-colors hover:bg-white/[0.03] focus-visible:bg-white/[0.03] focus-visible:outline-none"
      >
        <div className="relative w-[92px] shrink-0 overflow-hidden rounded-md border border-ink-800/80 bg-ink-950">
          <img
            src={head.thumbnailUrl}
            alt=""
            loading="lazy"
            className="aspect-video w-full object-cover opacity-85 transition-opacity group-hover:opacity-100"
            onError={e => {
              e.currentTarget.src = `https://i.ytimg.com/vi/${head.videoId}/hqdefault.jpg`;
            }}
          />
          <span className="absolute bottom-0.5 left-0.5 rounded bg-black/75 px-1 text-[7px] font-bold leading-4 text-slate-300">
            {teams.length}×
          </span>
        </div>

        <div className="min-w-0 flex-1">
          <div
            className="truncate text-[12px] font-semibold leading-tight text-slate-200 transition-colors group-hover:text-white"
            title={head.videoTitle}
          >
            {head.videoTitle}
          </div>
          <div className="mt-0.5 flex min-w-0 items-center gap-1 text-[10px] leading-tight text-slate-500">
            <span className="truncate text-slate-400">{head.channelName}</span>
            <span className="shrink-0 text-slate-700">·</span>
            <span className="shrink-0">{formatDate(head.publishedAt)}</span>
            <span className="hidden shrink-0 text-slate-700 sm:inline">·</span>
            <span className="hidden shrink-0 text-indigo-300/80 sm:inline">
              {teams.length} times neste vídeo
            </span>
          </div>
        </div>

        <a
          href={head.videoUrl}
          target="_blank"
          rel="noreferrer"
          onClick={e => e.stopPropagation()}
          className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-[10px] text-slate-500 transition-colors hover:bg-ink-800 hover:text-sky-300 sm:h-6 sm:w-6 sm:text-[9px]"
          title="Abrir o vídeo no YouTube"
        >
          ▶
        </a>

        <ChevronIcon open={open} />
      </div>

      {open && (
        <div className="grid grid-cols-1 gap-px border-y border-ink-800/50 bg-ink-800/40 sm:grid-cols-2 xl:grid-cols-3">
          {teams.map(team => (
            <GroupTeamRow
              key={team.id}
              team={team}
              isFavorite={favoriteIds.has(team.id)}
              onSelect={onSelect}
              onToggleFavorite={onToggleFavorite}
            />
          ))}
        </div>
      )}
    </div>
  );
};

export default VideoGroupCard;
