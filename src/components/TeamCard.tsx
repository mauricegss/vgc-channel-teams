import type { ReceivedTeam } from '../types';
import PokemonIcon from './PokemonIcon';
import { formatDate } from '../utils';

interface TeamCardProps {
  team: ReceivedTeam;
  isFavorite: boolean;
  onSelect: (team: ReceivedTeam) => void;
  onToggleFavorite: (team: ReceivedTeam) => void;
}

/**
 * Card de time usado nos dois painéis (feed e favoritos).
 * Destaca as informações principais: time completo, nome do canal,
 * data do vídeo, código de réplica e link do vídeo.
 */
const TeamCard = ({ team, isFavorite, onSelect, onToggleFavorite }: TeamCardProps) => {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onSelect(team)}
      onKeyDown={e => {
        if (e.key === 'Enter') onSelect(team);
      }}
      className="cursor-pointer rounded-lg border border-indigo-900/20 bg-indigo-950/15 hover:bg-indigo-950/35 hover:border-indigo-900/45 transition-all p-2 flex gap-2.5 group"
    >
      {/* Miniatura do vídeo */}
      <img
        src={team.thumbnailUrl}
        alt=""
        loading="lazy"
        className="w-28 aspect-video rounded object-cover shrink-0 bg-slate-900 group-hover:brightness-110 transition"
        onError={e => {
          e.currentTarget.src = `https://i.ytimg.com/vi/${team.videoId}/hqdefault.jpg`;
        }}
      />

      <div className="min-w-0 flex-1 flex flex-col gap-1">
        {/* Título do vídeo */}
        <span className="text-xs font-bold text-slate-200 line-clamp-2 leading-snug">
          {team.videoTitle}
        </span>

        {/* Nome do canal + data do vídeo */}
        <span className="text-[10px] text-slate-500 truncate">
          {team.channelName} • {formatDate(team.publishedAt)}
        </span>

        {/* Código de réplica + PokéPaste */}
        <div className="flex items-center gap-1 flex-wrap">
          {team.rentalCode && (
            <span
              className="text-[10px] text-indigo-300 font-mono bg-indigo-900/40 px-1.5 py-[1px] rounded select-all"
              title="Código de réplica (SV)"
            >
              🎮 {team.rentalCode}
            </span>
          )}
          {team.pokepasteUrl && (
            <a
              href={team.pokepasteUrl}
              target="_blank"
              rel="noreferrer"
              onClick={e => e.stopPropagation()}
              className="text-[10px] text-sky-300 bg-sky-950/60 border border-sky-900/50 px-1.5 py-[1px] rounded hover:bg-sky-900/40 transition-colors"
              title="Abrir PokéPaste (time completo)"
            >
              PokéPaste ↗
            </a>
          )}
          {!team.pokepasteUrl && team.rentalCode && (
            <span className="text-[10px] text-amber-300/80 bg-amber-950/40 border border-amber-900/40 px-1.5 py-[1px] rounded">
              {team.teamImages && team.teamImages.length > 0
                ? 'prints do time'
                : 'sem composição'}
            </span>
          )}
          {team.pasteSource === 'ai' && (
            <span
              className="text-[10px] text-purple-300 bg-purple-950/50 border border-purple-900/50 px-1.5 py-[1px] rounded"
              title="Time lido nas imagens por IA gratuita"
            >
              🤖 IA
            </span>
          )}
          {team.pasteSource === 'manual' && (
            <span
              className="text-[10px] text-emerald-300 bg-emerald-950/50 border border-emerald-900/50 px-1.5 py-[1px] rounded"
              title="PokéPaste colado por você"
            >
              ✍️ seu
            </span>
          )}
          {!team.pokepasteUrl && team.teamImages && team.teamImages.length > 0 && (
            <span
              className="text-[10px] text-sky-300/90 bg-sky-950/50 border border-sky-900/50 px-1.5 py-[1px] rounded"
              title="Prints do time encontrados no vídeo/tweet"
            >
              🖼️ {team.teamImages.length}
            </span>
          )}
        </div>

        {/* Time completo (ícones) + ações */}
        <div className="flex items-end justify-between gap-2 mt-auto pt-0.5">
          <div className="flex gap-0.5 flex-wrap min-w-0">
            {team.team.length > 0 ? (
              team.team.map((poke, i) => <PokemonIcon key={i} name={poke.name} size={22} />)
            ) : (
              <span className="text-[10px] text-slate-600">
                {team.teamImages && team.teamImages.length > 0
                  ? 'Prints do time — abra o card para ver'
                  : 'Código de réplica apenas — sem PokéPaste'}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {/* Favoritar / desfavoritar */}
            <button
              onClick={e => {
                e.stopPropagation();
                onToggleFavorite(team);
              }}
              className={`text-sm leading-none px-1 py-0.5 rounded transition-colors cursor-pointer ${
                isFavorite
                  ? 'text-amber-300 hover:text-amber-200 bg-amber-950/40'
                  : 'text-slate-500 hover:text-amber-300 hover:bg-slate-800/80'
              }`}
              title={isFavorite ? 'Remover dos favoritos' : 'Favoritar time'}
            >
              {isFavorite ? '⭐' : '☆'}
            </button>

            {/* Link do vídeo */}
            <a
              href={team.videoUrl}
              target="_blank"
              rel="noreferrer"
              onClick={e => e.stopPropagation()}
              className="text-[11px] leading-none px-1 py-0.5 rounded text-slate-500 hover:text-sky-300 hover:bg-slate-800/80 transition-colors"
              title="Abrir o vídeo no YouTube"
            >
              ▶
            </a>
          </div>
        </div>
      </div>
    </div>
  );
};

export default TeamCard;
