import type { ReceivedTeam } from '../types';
import PokemonIcon from './PokemonIcon';
import TeamBadges from './TeamBadges';
import { formatDate } from '../utils';

interface VideoGroupCardProps {
  /** Times do mesmo vídeo (>= 2). Todos compartilham título/thumb/canal. */
  teams: ReceivedTeam[];
  favoriteIds: Set<string>;
  onSelect: (team: ReceivedTeam) => void;
  onToggleFavorite: (team: ReceivedTeam) => void;
}

interface TimeBlockProps {
  team: ReceivedTeam;
  isFavorite: boolean;
  onSelect: (team: ReceivedTeam) => void;
  onToggleFavorite: (team: ReceivedTeam) => void;
}

/** Bloquinho clicável de um time dentro do vídeo. */
const TimeBlock = ({ team, isFavorite, onSelect, onToggleFavorite }: TimeBlockProps) => (
  <div
    role="button"
    tabIndex={0}
    onClick={() => onSelect(team)}
    onKeyDown={e => {
      if (e.key === 'Enter' || e.key === ' ') onSelect(team);
    }}
    className="relative cursor-pointer text-left rounded-md border border-slate-800/80 bg-slate-900/50 hover:bg-slate-800/70 hover:border-indigo-700/60 transition-all p-1.5 pr-6 focus:outline-none focus:border-indigo-600/70"
  >
    {/* Ícones do time (ou aviso de que não tem composição) */}
    <div className="flex gap-0.5 flex-wrap min-h-[18px]">
      {team.team.length > 0 ? (
        team.team.map((poke, i) => <PokemonIcon key={i} name={poke.name} size={18} />)
      ) : (
        <span className="text-[10px] text-slate-600">
          {team.teamImages && team.teamImages.length > 0 ? 'prints do time' : 'sem composição'}
        </span>
      )}
    </div>

    {/* Código / PokéPaste / origem */}
    <div className="mt-1">
      <TeamBadges team={team} />
    </div>

    {/* Favoritar sem abrir o detalhe */}
    <button
      onClick={e => {
        e.stopPropagation();
        onToggleFavorite(team);
      }}
      className={`absolute top-1 right-1 text-sm leading-none px-1 py-0.5 rounded transition-colors cursor-pointer ${
        isFavorite
          ? 'text-amber-300 hover:text-amber-200 bg-amber-950/40'
          : 'text-slate-500 hover:text-amber-300 hover:bg-slate-800/80'
      }`}
      title={isFavorite ? 'Remover dos favoritos' : 'Favoritar time'}
    >
      {isFavorite ? '⭐' : '☆'}
    </button>
  </div>
);

/**
 * Bloco de um vídeo que tem mais de um time: a thumb e o título aparecem
 * uma única vez no topo e cada time vira um bloquinho clicável embaixo
 * (abre o detalhe do time, com favoritar e PokéPaste próprios).
 */
const VideoGroupCard = ({ teams, favoriteIds, onSelect, onToggleFavorite }: VideoGroupCardProps) => {
  const head = teams[0];
  if (!head) return null;

  return (
    <div className="rounded-lg border border-indigo-900/30 bg-indigo-950/15 overflow-hidden">
      {/* Cabeçalho do vídeo (uma vez só) */}
      <div className="flex gap-2.5 p-2">
        <a
          href={head.videoUrl}
          target="_blank"
          rel="noreferrer"
          className="shrink-0 rounded"
          title="Abrir o vídeo no YouTube"
        >
          <img
            src={head.thumbnailUrl}
            alt=""
            loading="lazy"
            className="w-28 aspect-video rounded object-cover bg-slate-900 hover:brightness-110 transition"
            onError={e => {
              e.currentTarget.src = `https://i.ytimg.com/vi/${head.videoId}/hqdefault.jpg`;
            }}
          />
        </a>

        <div className="min-w-0 flex-1 flex flex-col gap-1">
          <a
            href={head.videoUrl}
            target="_blank"
            rel="noreferrer"
            className="text-xs font-bold text-slate-200 line-clamp-2 leading-snug hover:text-indigo-300 transition-colors"
          >
            {head.videoTitle}
          </a>

          <span className="text-[10px] text-slate-500 truncate">
            {head.channelName} • {formatDate(head.publishedAt)}
          </span>

          <div className="flex items-center gap-1.5 mt-auto">
            <span className="text-[10px] font-semibold text-indigo-300 bg-indigo-900/40 border border-indigo-800/60 px-2 py-[1px] rounded-full">
              {teams.length} times
            </span>
            <a
              href={head.videoUrl}
              target="_blank"
              rel="noreferrer"
              className="text-[11px] leading-none px-1 py-0.5 rounded text-slate-500 hover:text-sky-300 hover:bg-slate-800/80 transition-colors"
              title="Abrir o vídeo no YouTube"
            >
              ▶
            </a>
          </div>
        </div>
      </div>

      {/* Times do vídeo */}
      <div className="grid grid-cols-2 gap-1.5 px-2 pb-2">
        {teams.map(team => (
          <TimeBlock
            key={team.id}
            team={team}
            isFavorite={favoriteIds.has(team.id)}
            onSelect={onSelect}
            onToggleFavorite={onToggleFavorite}
          />
        ))}
      </div>
    </div>
  );
};

export default VideoGroupCard;
