import { useMemo } from 'react';
import type { ReceivedTeam } from '../types';
import TeamRow from './TeamRow';
import VideoGroupCard from './VideoGroupCard';

interface TeamListProps {
  variant: 'feed' | 'favorites';
  teams: ReceivedTeam[];
  loading: boolean;
  favoriteIds: Set<string>;
  hasChannels: boolean;
  onSelect: (team: ReceivedTeam) => void;
  onToggleFavorite: (team: ReceivedTeam) => void;
}

const EmptyIcon = ({ variant, hasChannels }: { variant: 'feed' | 'favorites'; hasChannels: boolean }) => (
  <svg
    viewBox="0 0 24 24"
    aria-hidden="true"
    className="h-4 w-4"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.7"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    {variant === 'favorites' ? (
      <path d="M12 3.6l2.55 5.2 5.75.85-4.15 4.05.98 5.7L12 16.7l-5.13 2.7.98-5.7L3.7 9.65l5.75-.85L12 3.6z" />
    ) : hasChannels ? (
      <>
        <circle cx="12" cy="12" r="8.4" />
        <path d="M12 8v4l2.6 1.6" />
      </>
    ) : (
      <>
        <rect x="3" y="4.5" width="18" height="12.5" rx="2" />
        <path d="M8 21h8M12 17v4M10.4 8.6l3.9 2.3-3.9 2.3z" />
      </>
    )}
  </svg>
);

const SkeletonRow = () => (
  <div className="flex items-center gap-2.5 px-3 py-2">
    <div className="aspect-video w-[92px] shrink-0 animate-pulse rounded-md bg-ink-800/60" />
    <div className="min-w-0 flex-1 space-y-1.5">
      <div className="h-2.5 w-3/4 animate-pulse rounded bg-ink-800" />
      <div className="h-2 w-1/2 animate-pulse rounded bg-ink-800/70" />
      <div className="h-4 w-2/3 animate-pulse rounded bg-ink-800/50" />
    </div>
  </div>
);

/**
 * Lista compacta usada no feed (esquerda) e nos favoritos (direita).
 * Times do mesmo vídeo ficam agrupados e o grupo é recolhível.
 */
const TeamList = ({
  variant,
  teams,
  loading,
  favoriteIds,
  hasChannels,
  onSelect,
  onToggleFavorite,
}: TeamListProps) => {
  const isFeed = variant === 'feed';

  const groups = useMemo(() => {
    const byVideo = new Map<string, ReceivedTeam[]>();
    for (const team of teams) {
      const key = team.videoId || team.id;
      const list = byVideo.get(key);
      if (list) list.push(team);
      else byVideo.set(key, [team]);
    }
    return [...byVideo.values()];
  }, [teams]);

  if (loading && teams.length === 0) {
    return (
      <div className="divide-y divide-ink-800/45">
        {Array.from({ length: 8 }, (_, i) => (
          <SkeletonRow key={i} />
        ))}
      </div>
    );
  }

  if (teams.length === 0) {
    return (
      <div className="px-6 py-12 text-center">
        <div className="mx-auto grid h-9 w-9 place-items-center rounded-lg border border-ink-800 bg-ink-900/60 text-slate-500">
          <EmptyIcon variant={variant} hasChannels={hasChannels} />
        </div>
        <p className="mt-2 text-[11px] font-semibold text-slate-300">
          {isFeed
            ? hasChannels
              ? 'Nenhum time no feed ainda'
              : 'Nenhum canal conectado'
            : 'Nenhum favorito ainda'}
        </p>
        <p className="mx-auto mt-1 max-w-[230px] text-[10px] leading-relaxed text-slate-500">
          {isFeed
            ? hasChannels
              ? 'Use Sincronizar na topbar para buscar os vídeos mais recentes.'
              : 'Abra Canais na topbar e cole a URL de um canal VGC.'
            : 'Clique na estrela de um time do feed para guardá-lo aqui.'}
        </p>
      </div>
    );
  }

  return (
    <div className="divide-y divide-ink-800/45">
      {groups.map(group =>
        group.length === 1 ? (
          <TeamRow
            key={group[0].id}
            team={group[0]}
            variant={variant}
            isFavorite={favoriteIds.has(group[0].id)}
            onSelect={onSelect}
            onToggleFavorite={onToggleFavorite}
          />
        ) : (
          <VideoGroupCard
            key={group[0].videoId || group[0].id}
            teams={group}
            favoriteIds={favoriteIds}
            onSelect={onSelect}
            onToggleFavorite={onToggleFavorite}
          />
        )
      )}
    </div>
  );
};

export default TeamList;
