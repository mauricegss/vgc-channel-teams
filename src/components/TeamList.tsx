import { useMemo } from 'react';
import type { ReceivedTeam } from '../types';
import TeamRow from './TeamRow';
import VideoGroupCard from './VideoGroupCard';
import { ClockIcon, StarIcon, TvIcon } from './icons';

interface TeamListProps {
  variant: 'feed' | 'favorites';
  teams: ReceivedTeam[];
  loading: boolean;
  favoriteIds: Set<string>;
  hasChannels: boolean;
  onSelect: (team: ReceivedTeam) => void;
  onToggleFavorite: (team: ReceivedTeam) => void;
}

const EmptyIcon = ({ variant, hasChannels }: { variant: 'feed' | 'favorites'; hasChannels: boolean }) => {
  const className = 'h-5 w-5';
  if (variant === 'favorites') return <StarIcon filled={false} className={className} />;
  if (hasChannels) return <ClockIcon className={className} />;
  return <TvIcon className={className} />;
};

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
      <div className="divide-y divide-ink-800/60">
        {Array.from({ length: 8 }, (_, i) => (
          <SkeletonRow key={i} />
        ))}
      </div>
    );
  }

  if (teams.length === 0) {
    return (
      <div className="px-6 py-12 text-center">
        <div className="mx-auto grid h-10 w-10 place-items-center text-faint">
          <EmptyIcon variant={variant} hasChannels={hasChannels} />
        </div>
        <p className="mt-1.5 text-xs font-semibold text-paper-dim">
          {isFeed
            ? hasChannels
              ? 'Nenhum time no feed ainda'
              : 'Nenhum canal conectado'
            : 'Nenhum favorito ainda'}
        </p>
        <p className="mx-auto mt-1 max-w-[240px] text-[13px] leading-relaxed text-muted">
          {isFeed
            ? hasChannels
              ? 'Clique em Sincronizar para buscar os vídeos mais recentes.'
              : 'Abra Canais na topbar e adicione o endereço de um canal.'
            : 'Toque na estrela de um time do feed para guardá-lo aqui.'}
        </p>
      </div>
    );
  }

  return (
    <div className="divide-y divide-ink-800/60">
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
