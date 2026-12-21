import { useState } from 'react';
import type { ReceivedTeam } from '../types';
import PokemonIcon from './PokemonIcon';
import TeamBadges from './TeamBadges';
import TeamPrintThumbs from './TeamPrintThumbs';
import FavoriteButton from './FavoriteButton';
import { ChevronDownIcon, PlayIcon } from './icons';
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
  <ChevronDownIcon
    className={`h-3.5 w-3.5 shrink-0 text-faint transition-transform ${open ? 'rotate-180' : ''}`}
  />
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
          <span className="text-[9px] text-faint">sem composição</span>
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
        className="group flex cursor-pointer items-center gap-2.5 px-3 py-2 transition-colors hover:bg-ink-850 focus-visible:bg-ink-850 focus-visible:outline-none"
      >
        <div className="relative w-[92px] shrink-0 overflow-hidden rounded-md border border-ink-800 bg-ink-950">
          <img
            src={head.thumbnailUrl}
            alt=""
            loading="lazy"
            className="aspect-video w-full object-cover opacity-85 transition-opacity group-hover:opacity-100"
            onError={e => {
              e.currentTarget.src = `https://i.ytimg.com/vi/${head.videoId}/hqdefault.jpg`;
            }}
          />
          <span className="absolute bottom-0.5 left-0.5 rounded-sm bg-ink-950/90 px-1 text-[9px] font-semibold leading-4 text-paper-dim">
            {teams.length} times
          </span>
        </div>

        <div className="min-w-0 flex-1">
          <div
            className="truncate text-[12px] font-semibold leading-tight text-paper transition-colors group-hover:text-accent-soft"
            title={head.videoTitle}
          >
            {head.videoTitle}
          </div>
          <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[10px] leading-tight text-muted">
            <span className="truncate text-paper-dim">{head.channelName}</span>
            <span className="shrink-0">{formatDate(head.publishedAt)}</span>
            <span className="hidden shrink-0 text-accent-soft sm:inline">
              {teams.length} times neste vídeo
            </span>
          </div>
        </div>

        <a
          href={head.videoUrl}
          target="_blank"
          rel="noreferrer"
          onClick={e => e.stopPropagation()}
          className="grid h-9 w-9 shrink-0 place-items-center rounded-md text-paper-dim transition-colors hover:bg-ink-800 hover:text-link sm:h-6 sm:w-6"
          title="Abrir o vídeo no YouTube"
          aria-label="Abrir o vídeo no YouTube"
        >
          <PlayIcon className="h-3.5 w-3.5" />
        </a>

        <ChevronIcon open={open} />
      </div>

      {open && (
        <div className="grid grid-cols-1 gap-px border-y border-ink-800/70 bg-ink-800/40 sm:grid-cols-2 xl:grid-cols-3">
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
