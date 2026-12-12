import { useMemo } from 'react';
import type { ReceivedTeam } from '../types';
import TeamCard from './TeamCard';
import VideoGroupCard from './VideoGroupCard';

interface TeamPanelProps {
  variant: 'feed' | 'favorites';
  teams: ReceivedTeam[];
  loading: boolean;
  favoriteIds: Set<string>;
  onSelect: (team: ReceivedTeam) => void;
  onToggleFavorite: (team: ReceivedTeam) => void;
}

const TeamPanel = ({
  variant,
  teams,
  loading,
  favoriteIds,
  onSelect,
  onToggleFavorite,
}: TeamPanelProps) => {
  const isFeed = variant === 'feed';

  /**
   * Agrupa os times por vídeo: quando um vídeo tem mais de um time, a thumb e
   * o título aparecem uma vez só (bloco do vídeo) e cada time vira um bloco
   * clicável embaixo, em vez de repetir o vídeo em vários cards.
   */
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

  return (
    <aside className="w-[400px] shrink-0 border-r border-slate-800/60 bg-slate-950/40 flex flex-col last:border-r-0 first:border-r">
      <div className="px-4 py-3 border-b border-slate-800/60 flex items-center justify-between">
        <h2 className="font-bold text-sm text-slate-200 tracking-wide">
          {isFeed ? '🆕 Feed de times novos' : '⭐ Favoritos'}
        </h2>
        <span
          className={`text-[11px] font-mono px-2 py-0.5 rounded-full ${
            isFeed ? 'text-indigo-300 bg-indigo-900/30' : 'text-amber-300 bg-amber-900/30'
          }`}
        >
          {teams.length}
        </span>
      </div>

      <div className="flex-1 overflow-y-auto custom-scrollbar p-3 space-y-2.5">
        {loading && teams.length === 0 && (
          <div className="text-center text-xs text-slate-500 py-10">Carregando…</div>
        )}

        {!loading && teams.length === 0 && (
          <div className="text-center text-xs text-slate-500 py-10 leading-relaxed">
            <div className="text-2xl mb-2">{isFeed ? '🎬' : '⭐'}</div>
            {isFeed ? (
              <>
                Nenhum time no feed ainda.
                <br />
                Adicione um canal no meio e clique em
                <span className="text-slate-300"> Sincronizar agora</span>.
              </>
            ) : (
              <>
                Nenhum favorito ainda.
                <br />
                Clique em <span className="text-amber-300">☆</span> num time do feed
                para salvá-lo aqui.
              </>
            )}
          </div>
        )}

        {groups.map(group =>
          group.length === 1 ? (
            <TeamCard
              key={group[0].id}
              team={group[0]}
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
    </aside>
  );
};

export default TeamPanel;
